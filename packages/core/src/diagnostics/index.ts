export { DIAGNOSTIC_CODES, isDiagnosticCode } from "./codes.ts";
export type { CodeInfo, DiagnosticCode } from "./codes.ts";
export type { Diagnostic, Result, Severity } from "./types.ts";
export { createSink, diagnostic, fail, hasErrors, ok, toResult } from "./result.ts";
export type { DiagnosticOptions, DiagnosticSink } from "./result.ts";
export { appendPointer, escapePointerSegment, pointer } from "./pointer.ts";
export type { PointerSegment } from "./pointer.ts";
