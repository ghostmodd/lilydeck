/**
 * `deck_export` (14-mcp.md): a pptx file or a `.lilideck` container of the current
 * revision. With a workspace the file goes through `Workspace.write` (`delivery:
 * "workspace"`); without one the bytes come back in the result as a `resource` block
 * (`ToolEnv.attach`) with a `lilideck://exports/{deckId}/{name}` label, limited by
 * `maxInlineBytes`. Names follow `support/export_name.ts`. `onExport` (`ToolEnv.exported`)
 * runs after the file is written or attached.
 */
import { packBundle } from "lilideck/bundle";
import { exportPptx } from "lilideck/export";
import { z } from "zod";
import { deckNotFound, ToolError } from "../errors.ts";
import { defineTool } from "./contract.ts";
import { WorkspaceContractError } from "./support/bytes.ts";
import { operationFailed } from "./support/core_result.ts";
import { capDiagnostics } from "./support/diagnostics.ts";
import {
  EXPORT_MIME_TYPES,
  MAX_NAME_ARGUMENT,
  defaultExportFileName,
  exportFileName,
} from "./support/export_name.ts";
import { DeckIdArg, diagnosticsOut } from "./support/schemas.ts";
import { fitMutationResult } from "./support/truncate.ts";

const Input = z.strictObject({
  deckId: DeckIdArg,
  format: z.enum(["pptx", "lilideck"]).optional().describe("Default 'pptx'."),
  name: z
    .string()
    .min(1)
    .max(MAX_NAME_ARGUMENT)
    .optional()
    .describe(
      "File name; the format extension is optional (the server adds it). 1–100 characters " +
        "without the extension, at most 200 UTF-8 bytes: Unicode letters and digits, space, " +
        "'.', '_' and '-'; it does not start with a dot or end with a dot or a space. " +
        "Default: from the deck title.",
    ),
  overwrite: z.boolean().optional().describe("Replace an existing file. Default false."),
});

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.number().int().positive(),
  format: z.enum(["pptx", "lilideck"]),
  name: z.string(),
  bytes: z.number().int().nonnegative(),
  mimeType: z.string(),
  delivery: z.enum(["workspace", "inline"]),
  uri: z.string(),
  file: z.string().optional(),
  ...diagnosticsOut,
});

export const deckExport = defineTool({
  name: "deck_export",
  title: "Export a deck",
  description: (settings) =>
    "Exports the current revision of a deck as a .pptx file (default) or a .lilideck " +
    "container. " +
    (settings.workspace === undefined
      ? "The bytes come back in this result as an embedded resource block after the JSON; " +
        "overwrite has no effect here. Returns the name, size, a uri that only labels the " +
        "embedded file (nothing can be read from it) and export diagnostics."
      : "The file is saved in the host's workspace; an existing file is replaced only with " +
        "overwrite: true. Returns the name, size, address, a file reference and export " +
        "diagnostics. deck_import accepts that file reference."),
  action: "deck:export",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  async handler(args, env) {
    const { settings, context } = env;
    const format = args.format ?? "pptx";
    const record = await env.store.get(args.deckId);
    if (record === undefined) throw deckNotFound(args.deckId);
    const { deck, meta, revision } = record;
    const name =
      args.name === undefined
        ? defaultExportFileName(meta.title, record.id, format)
        : exportFileName(args.name, format);
    const mimeType = EXPORT_MIME_TYPES[format];
    const assets = env.store.assetStore(record.id);
    const limits = settings.assetGate?.limits;
    const assetLimits = limits === undefined ? {} : { assetLimits: limits };
    const exported =
      format === "pptx"
        ? await exportPptx(deck, assets, {
            ...(meta.title === undefined ? {} : { title: meta.title }),
            timestamp: meta.updatedAt,
            ...assetLimits,
          })
        : await packBundle(deck, assets, assetLimits);
    if (!exported.ok) operationFailed(exported.diagnostics, "The deck could not be exported.");
    const bytes = exported.value;

    let delivery: "workspace" | "inline";
    let uri: string;
    let file: string | undefined;
    const { workspace } = settings;
    if (workspace !== undefined) {
      const overwrite = args.overwrite ?? false;
      const answer = await workspace.write(
        { deckId: record.id, name, mimeType, bytes, overwrite },
        context,
      );
      if (answer === undefined) {
        throw new ToolError(
          "mcp/file-exists",
          overwrite
            ? `The workspace already has '${name}' and cannot replace it: choose another name.`
            : `The workspace already has '${name}': pass overwrite: true to replace it.`,
          { data: { name } },
        );
      }
      const checked = WriteAnswerSchema.safeParse(answer);
      if (!checked.success) {
        throw new WorkspaceContractError("Workspace.write: the answer is not { uri, file? }.");
      }
      delivery = "workspace";
      ({ uri, file } = checked.data);
    } else {
      if (bytes.length > settings.limits.maxInlineBytes) {
        throw new ToolError(
          "mcp/limit-exceeded",
          `The file has ${bytes.length} bytes, more than ${settings.limits.maxInlineBytes} ` +
            "that this server returns in a result.",
          { data: { limit: "maxInlineBytes" } },
        );
      }
      delivery = "inline";
      uri = `lilideck://exports/${encodeURIComponent(record.id)}/${encodeURIComponent(name)}`;
      env.attach([{ type: "resource", resource: { uri, mimeType, blob: toBase64(bytes) } }]);
    }
    await env.exported({
      deckId: record.id,
      revision,
      format,
      name,
      bytes: bytes.length,
      delivery,
      uri,
    });
    return fitMutationResult(
      {
        deckId: record.id,
        revision,
        format,
        name,
        bytes: bytes.length,
        mimeType,
        delivery,
        uri,
        ...(file === undefined ? {} : { file }),
        ...capDiagnostics(exported.diagnostics, settings.limits.maxDiagnostics),
      },
      settings.limits.maxResultChars,
    );
  },
});

/** The answer of `Workspace.write` other than `undefined`; anything else breaks its contract. */
const WriteAnswerSchema = z.strictObject({
  uri: z.string().min(1),
  file: z.string().min(1).exactOptional(),
});

/** Standard base64; chunked, because a spread of a large array overflows the call stack. */
function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}
