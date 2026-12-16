/**
 * Turning a failed core `Result` into a tool error (14-mcp.md, "Ошибки"): the core's
 * diagnostics go to the agent as they are, with two exceptions. `import/internal-error`
 * is never shown to the agent: the call ends with `mcp/internal`. `import/aborted` is
 * `mcp/cancelled`.
 */
import type { Diagnostic } from "lilydeck";
import { ToolError } from "../../errors.ts";

/** An importer defect reported by the core; the pipeline turns it into `mcp/internal`. */
export class CoreDefectError extends Error {
  readonly diagnostics: readonly Diagnostic[];
  constructor(diagnostics: readonly Diagnostic[]) {
    super("The core reported an internal error.");
    this.name = "CoreDefectError";
    this.diagnostics = diagnostics;
  }
}

/** Throws the tool error of a failed core call. */
export function operationFailed(diagnostics: readonly Diagnostic[], message: string): never {
  if (diagnostics.some((d) => d.code === "import/internal-error")) {
    throw new CoreDefectError(diagnostics);
  }
  if (diagnostics.some((d) => d.code === "import/aborted")) {
    throw new ToolError("mcp/cancelled", "The request was cancelled.");
  }
  throw new ToolError("mcp/operation-failed", message, { diagnostics });
}
