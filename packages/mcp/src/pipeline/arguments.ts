/**
 * Step 2 of the pipeline (14-mcp.md, "Конвейер вызова"): strict checking of the
 * arguments. A problem is `mcp/invalid-arguments` with diagnostics whose paths point into
 * the arguments; an unknown top-level key points to the key itself. Checked arguments
 * are handed on as a deep frozen copy: changing them in place changes nothing.
 */
import type { z } from "zod";
import { ToolError, type ArgumentDiagnostic } from "../errors.ts";

const escape = (key: PropertyKey) => String(key).replace(/~/g, "~0").replace(/\//g, "~1");
const pointer = (path: readonly PropertyKey[]) => path.map((key) => `/${escape(key)}`).join("");

/** Zod issues as `mcp/invalid-arguments` diagnostics. */
export function argumentDiagnostics(issues: readonly z.core.$ZodIssue[]): ArgumentDiagnostic[] {
  return issues.flatMap((issue): ArgumentDiagnostic[] =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => ({
          code: "mcp/invalid-arguments",
          severity: "error",
          path: pointer([...issue.path, key]),
          message: `Unknown argument '${key}'.`,
          data: { reason: "unknown-field" },
        }))
      : [
          {
            code: "mcp/invalid-arguments",
            severity: "error",
            path: pointer(issue.path),
            message: issue.message,
            data: { reason: issue.code },
          },
        ],
  );
}

/** Deep freeze of a JSON-like value (arguments come from JSON or a hook). */
export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

export type ParsedArguments =
  | { ok: true; args: Readonly<Record<string, unknown>> }
  | { ok: false; diagnostics: ArgumentDiagnostic[] };

/**
 * Parses `raw` (absent arguments are `{}`) and returns a frozen copy. A value that cannot
 * be copied (a function from a hook) throws: the caller decides what that means.
 */
export function parseArguments(schema: z.ZodType, raw: unknown): ParsedArguments {
  const parsed = schema.safeParse(raw === undefined ? {} : raw);
  if (!parsed.success) return { ok: false, diagnostics: argumentDiagnostics(parsed.error.issues) };
  return { ok: true, args: deepFreeze(structuredClone(parsed.data as Record<string, unknown>)) };
}

export function invalidArguments(diagnostics: ArgumentDiagnostic[]): ToolError {
  return new ToolError("mcp/invalid-arguments", "The arguments do not match the tool's schema.", {
    diagnostics,
  });
}
