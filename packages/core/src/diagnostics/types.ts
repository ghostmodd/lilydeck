import type { DiagnosticCode } from "./codes.ts";

export type Severity = "error" | "warning" | "info";

/** Structured message about a problem, a loss or a notable event (10-diagnostics.md). */
export interface Diagnostic {
  /** Stable code `<group>/<name>` from the registry in `codes.ts`. */
  code: DiagnosticCode;
  severity: Severity;
  /** JSON Pointer into the document the diagnostic refers to. */
  path?: string;
  /** Short English explanation. Not part of the contract. */
  message: string;
  /** Machine-readable details; the shape depends on the code. */
  data?: Record<string, unknown>;
}

/**
 * Outcome of every core function that consumes input. Invariant: `ok` is `false`
 * if and only if `diagnostics` contains at least one `error`.
 */
export type Result<T> =
  { ok: true; value: T; diagnostics: Diagnostic[] } | { ok: false; diagnostics: Diagnostic[] };
