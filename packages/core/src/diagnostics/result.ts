import { DIAGNOSTIC_CODES, type DiagnosticCode } from "./codes.ts";
import type { Diagnostic, Result, Severity } from "./types.ts";

export interface DiagnosticOptions {
  path?: string;
  data?: Record<string, unknown>;
  /**
   * Only for codes that the registry allows with a second severity
   * (`alsoSeverity`). Any other value is a programming error.
   */
  severity?: Severity;
}

/**
 * Creates a diagnostic whose severity comes from the registry, so a code can never
 * be reported with a severity the spec does not define.
 */
export function diagnostic(
  code: DiagnosticCode,
  message: string,
  options: DiagnosticOptions = {},
): Diagnostic {
  const info: { severity: Severity; alsoSeverity?: Severity } = DIAGNOSTIC_CODES[code];
  let severity = info.severity;
  if (options.severity !== undefined && options.severity !== severity) {
    if (options.severity !== info.alsoSeverity) {
      throw new TypeError(`Diagnostic ${code} cannot be reported as ${options.severity}.`);
    }
    severity = options.severity;
  }
  const result: Diagnostic = { code, severity, message };
  if (options.path !== undefined) result.path = options.path;
  if (options.data !== undefined) result.data = options.data;
  return result;
}

export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === "error");
}

/** Successful result. Throws if `diagnostics` contain an error: that would break the invariant. */
export function ok<T>(value: T, diagnostics: Diagnostic[] = []): Result<T> {
  if (hasErrors(diagnostics))
    throw new TypeError("ok() received error diagnostics; use toResult().");
  return { ok: true, value, diagnostics };
}

/** Failed result. Throws if no diagnostic is an error: that would break the invariant. */
export function fail<T = never>(diagnostics: Diagnostic[]): Result<T> {
  if (!hasErrors(diagnostics))
    throw new TypeError("fail() requires at least one error diagnostic.");
  return { ok: false, diagnostics };
}

/** `ok` iff no diagnostic is an error; the value is dropped otherwise. */
export function toResult<T>(value: T, diagnostics: Diagnostic[]): Result<T> {
  return hasErrors(diagnostics) ? { ok: false, diagnostics } : { ok: true, value, diagnostics };
}

/** Collects diagnostics in order of discovery. */
export interface DiagnosticSink {
  readonly diagnostics: readonly Diagnostic[];
  add(code: DiagnosticCode, message: string, options?: DiagnosticOptions): void;
  push(diagnostic: Diagnostic): void;
  /**
   * Appends every item with a loop. Input-sized arrays must never be spread into a call:
   * past ~100k arguments the engine throws `RangeError`, and a public function would throw.
   */
  pushAll(diagnostics: Iterable<Diagnostic>): void;
  hasErrors(): boolean;
  /** `ok` iff nothing collected so far is an error. */
  result<T>(value: T): Result<T>;
}

export function createSink(): DiagnosticSink {
  const diagnostics: Diagnostic[] = [];
  return {
    diagnostics,
    add(code, message, options) {
      diagnostics.push(diagnostic(code, message, options));
    },
    push(item) {
      diagnostics.push(item);
    },
    pushAll(items) {
      for (const item of items) diagnostics.push(item);
    },
    hasErrors() {
      return hasErrors(diagnostics);
    },
    result(value) {
      return toResult(value, [...diagnostics]);
    },
  };
}
