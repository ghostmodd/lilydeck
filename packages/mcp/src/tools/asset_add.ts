/**
 * `asset_add` (14-mcp.md): puts a picture into the asset catalogue of a deck through the
 * core gate (`ToolEnv.store.assetStore(deckId).put`). The revision does not change and
 * there is no `onDeckChange`: the operation that references the picture adds it to the
 * manifest. A full catalogue (`maxAssetsPerDeck`) refuses a new picture; the same bytes
 * again give the same id.
 */
import { admitAsset } from "lilideck";
import { z } from "zod";
import { ToolError } from "../errors.ts";
import { defineTool } from "./contract.ts";
import {
  byteSourceShape,
  exactlyOneByteSource,
  publishByteSource,
  readByteSource,
} from "./support/bytes.ts";
import { operationFailed } from "./support/core_result.ts";
import { DeckIdArg, DiagnosticOut } from "./support/schemas.ts";

const Input = z
  .strictObject({ deckId: DeckIdArg, ...byteSourceShape })
  .superRefine(exactlyOneByteSource);

const Output = z.strictObject({
  deckId: DeckIdArg,
  asset: z.strictObject({
    id: z.string(),
    type: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    bytes: z.number().int().positive(),
    orientation: z.number().int().optional(),
  }),
  diagnostics: z.array(DiagnosticOut),
});

export const assetAdd = defineTool({
  name: "asset_add",
  title: "Add a picture",
  description: (settings) =>
    "Adds a PNG, JPEG or GIF picture to a deck" +
    (settings.workspace === undefined
      ? ", passed as base64 (the file content). File references are not available on this server. "
      : ": pass exactly one of file (a reference in the host's workspace) and base64 (the file " +
        "content). ") +
    "Metadata is removed. Returns the asset id and pixel size; the same picture gives the " +
    "same id. Next: a picture slot value {asset, alt} or an image element in deck_apply.",
  action: "deck:write",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  input: Input,
  publish: publishByteSource,
  output: Output,
  deckId: (args) => args.deckId,
  locks: true,
  async handler(args, env) {
    const { settings } = env;
    const bytes = await readByteSource(args, env);
    const catalog = await env.store.listAssets(args.deckId);
    if (catalog.length >= settings.limits.maxAssetsPerDeck) {
      // A full catalogue still takes the same bytes again: the gate tells their id.
      const probe = await admitAsset(bytes, settings.assetGate);
      if (probe.ok && !catalog.some((ref) => ref.id === probe.value.ref.id)) {
        throw new ToolError(
          "mcp/limit-exceeded",
          `The deck already has ${catalog.length} assets, the most this server keeps.`,
          { data: { limit: "maxAssetsPerDeck" } },
        );
      }
    }
    const put = await env.store.assetStore(args.deckId).put(bytes);
    if (!put.ok) operationFailed(put.diagnostics, "The picture was rejected.");
    const { id, meta } = put.value;
    return {
      deckId: args.deckId,
      asset: { id, ...meta },
      diagnostics: [...put.diagnostics],
    };
  },
});
