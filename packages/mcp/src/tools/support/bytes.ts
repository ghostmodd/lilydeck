/**
 * Bytes from the `file` or `base64` argument (14-mcp.md, "Рабочая область", "Лимиты"),
 * used by `deck_import` and `asset_add`.
 *
 * - `file` needs a workspace (`mcp/unsupported` without one). The workspace gets
 *   `maxFileBytes`; a missing or refused file is `mcp/file-not-found`, the length is
 *   checked again here (`mcp/limit-exceeded`, `data.limit = "maxFileBytes"`). A workspace
 *   answer that is not a `Uint8Array` breaks its contract (`WorkspaceContractError`,
 *   `mcp/internal`).
 * - `base64` is checked before decoding: its length against `maxInlineBytes`, then the
 *   standard alphabet with `=` padding and no whitespace (`mcp/invalid-arguments`). The
 *   check is linear: a length that is a multiple of 4 and one character class, so a string
 *   of `maxInlineBytes` does not overflow the regular expression engine.
 *
 * The input schemas use `byteSourceShape` and `exactlyOneByteSource`, so "both or none"
 * fails at the argument step, before authorization; `publishByteSource` leaves `file` out
 * of the published schema on a server without a workspace.
 */
import { z } from "zod";
import { ToolError } from "../../errors.ts";
import type { ToolEnv, ToolSettings } from "../contract.ts";

/** A workspace answer that breaks its contract: `mcp/internal` (the message goes to the logs only). */
export class WorkspaceContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceContractError";
  }
}

export const FileRefSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((value) => !value.includes("\u0000"), { message: "Must not contain a NUL character." })
  .describe("Reference to a file in the host's workspace, on a server that has one.");

export const Base64Schema = z
  .string()
  .describe("File content in standard base64 with '=' padding, no whitespace.");

/** Fields of a tool input that takes bytes. */
export const byteSourceShape = {
  file: FileRefSchema.optional(),
  base64: Base64Schema.optional(),
};

/**
 * The `publish` hook of a tool with `byteSourceShape`: without a workspace the published
 * schema does not declare `file` (14-mcp.md, "Общие правила"). The server still checks
 * the full shape: a call with `file` gets `mcp/unsupported`.
 */
export function publishByteSource(
  schema: Record<string, unknown>,
  settings: ToolSettings,
): Record<string, unknown> {
  if (settings.workspace !== undefined) return schema;
  const { file: _file, ...properties } = schema.properties as Record<string, unknown>;
  return { ...schema, properties };
}

/** Refinement for an input object with `byteSourceShape`: exactly one of the two. */
export function exactlyOneByteSource(
  value: { file?: string | undefined; base64?: string | undefined },
  ctx: z.core.$RefinementCtx,
): void {
  if ((value.file === undefined) === (value.base64 === undefined)) {
    ctx.addIssue({ code: "custom", message: "Give exactly one of file and base64.", path: [] });
  }
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const isBase64 = (text: string) => text.length % 4 === 0 && BASE64.test(text);

function invalidBase64(): ToolError {
  return new ToolError("mcp/invalid-arguments", "base64 is not valid standard base64.", {
    diagnostics: [
      {
        code: "mcp/invalid-arguments",
        severity: "error",
        path: "/base64",
        message: "Expected standard base64 with '=' padding and no whitespace.",
        data: { reason: "base64" },
      },
    ],
  });
}

/** Decodes strict standard base64 of at most `maxBytes` decoded bytes. */
export function decodeBase64(text: string, maxBytes: number): Uint8Array {
  // Decoded size is at least 3/4 of the length minus the padding.
  if (Math.floor((text.length * 3) / 4) - 2 > maxBytes) {
    throw new ToolError("mcp/limit-exceeded", `base64 decodes to more than ${maxBytes} bytes.`, {
      data: { limit: "maxInlineBytes" },
    });
  }
  if (!isBase64(text)) throw invalidBase64();
  const binary = atob(text);
  if (binary.length > maxBytes) {
    throw new ToolError("mcp/limit-exceeded", `base64 decodes to more than ${maxBytes} bytes.`, {
      data: { limit: "maxInlineBytes" },
    });
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The bytes named by the arguments. */
export async function readByteSource(
  source: { file?: string | undefined; base64?: string | undefined },
  env: ToolEnv,
): Promise<Uint8Array> {
  const { limits, workspace } = env.settings;
  if (source.base64 !== undefined && source.file === undefined) {
    return decodeBase64(source.base64, limits.maxInlineBytes);
  }
  if (source.file === undefined || source.base64 !== undefined) {
    throw new ToolError("mcp/invalid-arguments", "Give exactly one of file and base64.", {
      diagnostics: [
        {
          code: "mcp/invalid-arguments",
          severity: "error",
          path: "",
          message: "Give exactly one of file and base64.",
          data: { reason: "exactly-one-source" },
        },
      ],
    });
  }
  if (workspace === undefined) {
    throw new ToolError(
      "mcp/unsupported",
      "This server has no workspace: pass the file content as base64.",
    );
  }
  const bytes = await workspace.read(source.file, { maxBytes: limits.maxFileBytes }, env.context);
  if (bytes === undefined) {
    throw new ToolError("mcp/file-not-found", "The workspace has no such file.");
  }
  if (!(bytes instanceof Uint8Array)) {
    throw new WorkspaceContractError("Workspace.read: the answer is not a Uint8Array.");
  }
  if (bytes.length > limits.maxFileBytes) {
    throw new ToolError(
      "mcp/limit-exceeded",
      `The file is larger than ${limits.maxFileBytes} bytes.`,
      {
        data: { limit: "maxFileBytes" },
      },
    );
  }
  return bytes;
}
