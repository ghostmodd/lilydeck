/**
 * Diagnostics in tool results (14-mcp.md, "Общие правила"): the core's diagnostics go to
 * the agent as they are. Above `maxDiagnostics`, the first errors, then warnings, then
 * infos are kept, each level in its original order, and the rest is counted in
 * `diagnosticsOmitted`.
 */
import type { ToolDiagnostic } from "../../errors.ts";

const LEVELS = ["error", "warning", "info"] as const;

export interface CappedDiagnostics<D extends ToolDiagnostic> {
  diagnostics: D[];
  /** Present only when something was dropped. */
  diagnosticsOmitted?: number;
}

export function capDiagnostics<D extends ToolDiagnostic>(
  diagnostics: readonly D[],
  maxDiagnostics: number,
): CappedDiagnostics<D> {
  const max = Math.floor(maxDiagnostics);
  if (diagnostics.length <= max) return { diagnostics: [...diagnostics] };
  const kept: D[] = [];
  for (const level of LEVELS) {
    for (const d of diagnostics) {
      if (kept.length === max) break;
      if (d.severity === level) kept.push(d);
    }
  }
  return { diagnostics: kept, diagnosticsOmitted: diagnostics.length - kept.length };
}
