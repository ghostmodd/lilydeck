import { diagnostic, fail, type DiagnosticCode, type Result } from "../../diagnostics/index.ts";

/** Failed result with one error diagnostic; severity comes from the registry. */
export function failure(
  code: DiagnosticCode,
  message: string,
  data?: Record<string, unknown>,
): Result<never> {
  return fail([diagnostic(code, message, data === undefined ? {} : { data })]);
}
