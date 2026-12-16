import type { Diagnostic } from "lilideck";

/**
 * The registry of server error codes (14-mcp.md, "Реестр кодов mcp/"). It mirrors the
 * table of the spec; a test parses the table and compares. A new code is added to the
 * spec first, then here. The core's registry does not contain these codes: they
 * describe the server, not a document.
 */
export const MCP_ERROR_CODES = Object.freeze({
  "mcp/invalid-arguments": "Arguments did not pass the tool's schema; paths are in diagnostics.",
  "mcp/unauthenticated": "authenticate did not recognise the caller.",
  "mcp/forbidden": "authorize denied the call.",
  "mcp/hook-rejected": "The beforeTool hook rejected the call.",
  "mcp/deck-not-found": "There is no deck with this id.",
  "mcp/slide-not-found": "The deck has no such slide.",
  "mcp/element-not-found": "The slide has no such element.",
  "mcp/template-not-found": "The server has no template with this name.",
  "mcp/file-not-found": "The workspace did not return a file for the reference.",
  "mcp/file-exists": "A file with this name exists and overwrite is not set.",
  "mcp/revision-conflict": "The deck has changed; the current revision is in data.currentRevision.",
  "mcp/operation-failed": "The core rejected the input; reasons are in diagnostics.",
  "mcp/limit-exceeded": "A server limit was exceeded; its name is in data.limit.",
  "mcp/unsupported":
    "The host did not configure this capability: a file reference without a workspace.",
  "mcp/cancelled": "The request was cancelled.",
  "mcp/internal": "Unexpected failure of the server or of a host callback; see errorId.",
} as const);

export type McpErrorCode = keyof typeof MCP_ERROR_CODES;

/** A host's own code: `host/` and a name of lowercase Latin letters, digits and hyphens. */
export type HostErrorCode = `host/${string}`;

const HOST_CODE = /^host\/[a-z0-9-]+$/;

/** True for a registry code or a well-formed host code. */
export function isErrorCode(code: unknown): code is McpErrorCode | HostErrorCode {
  return typeof code === "string" && (Object.hasOwn(MCP_ERROR_CODES, code) || HOST_CODE.test(code));
}

/**
 * A diagnostic of `mcp/invalid-arguments`: the same shape as a core diagnostic, with a
 * JSON Pointer into the arguments (14-mcp.md, "Ошибки").
 */
export interface ArgumentDiagnostic {
  code: "mcp/invalid-arguments";
  severity: "error";
  path: string;
  message: string;
  data?: Record<string, unknown>;
}

/** A diagnostic in a tool result: from the core, or about the arguments. */
export type ToolDiagnostic = Diagnostic | ArgumentDiagnostic;

/** The error of a failed tool call: `{ "error": ToolFailure }` in the text block. */
export interface ToolFailure {
  code: McpErrorCode | HostErrorCode;
  message: string;
  data?: Record<string, unknown>;
  /** Only for `mcp/internal`. */
  errorId?: string;
  diagnostics?: ToolDiagnostic[];
  diagnosticsOmitted?: number;
}

/**
 * An expected failure of a tool call. Handlers and host callbacks throw it; the server
 * turns it into a tool error with this code and message. Any other exception becomes
 * `mcp/internal` without its text. The constructor throws `TypeError` for a code that is
 * neither in the registry nor of the form `host/<name>`.
 */
export class ToolError extends Error {
  readonly code: McpErrorCode | HostErrorCode;
  readonly data: Record<string, unknown> | undefined;
  readonly diagnostics: readonly ToolDiagnostic[] | undefined;

  constructor(
    code: McpErrorCode | HostErrorCode,
    message: string,
    details?: { data?: Record<string, unknown>; diagnostics?: readonly ToolDiagnostic[] },
  ) {
    if (!isErrorCode(code)) {
      throw new TypeError(`ToolError: '${String(code)}' is not a registry code or host/<name>.`);
    }
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.data = details?.data;
    this.diagnostics = details?.diagnostics;
  }
}

/** `mcp/deck-not-found` with the one message every tool uses. */
export function deckNotFound(deckId: string): ToolError {
  return new ToolError("mcp/deck-not-found", `There is no deck '${deckId}'.`);
}
