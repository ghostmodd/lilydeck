import type { Severity } from "./types.ts";

export interface CodeInfo {
  /** Severity the code is reported with. */
  readonly severity: Severity;
  /** A second severity the spec allows for the same code (`import/geometry-degraded`: info). */
  readonly alsoSeverity?: Severity;
}

/**
 * The single registry of diagnostic codes. It mirrors the tables of
 * docs/spec/10-diagnostics.md; `pnpm check:diagnostics` fails on any difference.
 * A new code is added to the spec first, then here.
 */
export const DIAGNOSTIC_CODES = {
  // schema — document validation
  "schema/unknown-field": { severity: "error" },
  "schema/missing-field": { severity: "error" },
  "schema/invalid-type": { severity: "error" },
  "schema/invalid-value": { severity: "error" },
  "schema/unsupported-version": { severity: "error" },
  "schema/duplicate-id": { severity: "error" },
  "schema/dangling-link": { severity: "error" },
  "schema/unknown-asset": { severity: "error" },
  "schema/geometry-constraint": { severity: "error" },
  "schema/role-constraint": { severity: "error" },
  "schema/duplicate-slot": { severity: "error" },
  "schema/table-grid": { severity: "error" },
  "schema/chart-data": { severity: "error" },
  "schema/template-invalid": { severity: "error" },
  "schema/orphan-asset": { severity: "warning" },
  "schema/element-off-slide": { severity: "warning" },

  // asset and bundle
  "asset/too-large": { severity: "error" },
  "asset/too-many-pixels": { severity: "error" },
  "asset/unsupported-type": { severity: "error" },
  "asset/corrupt": { severity: "error" },
  "asset/missing": { severity: "error" },
  "asset/mismatch": { severity: "error" },
  "asset/converted": { severity: "info" },
  "asset/metadata-removed": { severity: "info" },
  "bundle/invalid-structure": { severity: "error" },

  // limit — protective layer limits
  "limit/file-size": { severity: "error" },
  "limit/entries": { severity: "error" },
  "limit/uncompressed-size": { severity: "error" },
  "limit/compression-ratio": { severity: "error" },
  "limit/xml-size": { severity: "error" },
  "limit/xml-depth": { severity: "error" },
  "limit/xml-attributes": { severity: "error" },
  "limit/xml-namespaces": { severity: "error" },
  "limit/slides": { severity: "error" },
  "limit/elements": { severity: "error" },
  "limit/grid-cells": { severity: "error" },
  "limit/json-size": { severity: "error" },
  "limit/json-depth": { severity: "error" },

  // import — errors
  "import/not-zip": { severity: "error" },
  "import/encrypted": { severity: "error" },
  "import/zip-unsupported": { severity: "error" },
  "import/zip-inconsistent": { severity: "error" },
  "import/unsafe-part-name": { severity: "error" },
  "import/not-pptx": { severity: "error" },
  "import/strict-ooxml-unsupported": { severity: "error" },
  "import/xml-doctype": { severity: "error" },
  "import/xml-malformed": { severity: "error" },
  "import/aborted": { severity: "error" },
  "import/internal-error": { severity: "error" },

  // import — dropped
  "import/macros-dropped": { severity: "warning" },
  "import/embedded-object-dropped": { severity: "warning" },
  "import/external-link-dropped": { severity: "warning" },
  "import/font-embedded-dropped": { severity: "warning" },
  "import/media-dropped": { severity: "warning" },
  "import/animation-dropped": { severity: "warning" },
  "import/element-dropped": { severity: "warning" },
  "import/chart-dropped": { severity: "warning" },
  "import/field-dropped": { severity: "warning" },
  "import/link-dropped": { severity: "warning" },

  // import — simplified
  "import/fill-degraded": { severity: "warning" },
  "import/stroke-degraded": { severity: "warning" },
  "import/geometry-degraded": { severity: "warning", alsoSeverity: "info" },
  "import/effect-dropped": { severity: "warning" },
  "import/text-degraded": { severity: "warning" },
  "import/image-degraded": { severity: "warning" },
  "import/image-placeholder": { severity: "warning" },
  "import/table-degraded": { severity: "warning" },
  "import/chart-degraded": { severity: "warning" },
  "import/color-fallback": { severity: "warning" },
  "import/value-clamped": { severity: "warning" },
  "import/broken-relationship": { severity: "warning" },
  "import/hidden-slide": { severity: "warning" },
  "import/group-flattened": { severity: "info" },

  // op — operations
  "op/invalid": { severity: "error" },
  "op/too-many-ops": { severity: "error" },
  "op/unknown-slide": { severity: "error" },
  "op/unknown-element": { severity: "error" },
  "op/unknown-layout": { severity: "error" },
  "op/unknown-slot": { severity: "error" },
  "op/unknown-asset": { severity: "error" },
  "op/slot-value-type": { severity: "error" },
  "op/required-slot-missing": { severity: "error" },
  "op/slot-not-found": { severity: "error" },
  "op/template-required": { severity: "error" },
  "op/template-mismatch": { severity: "error" },
  "op/index-out-of-range": { severity: "error" },
  "op/immutable-field": { severity: "error" },
  "op/slot-overflow": { severity: "warning" },
  "op/slot-unfilled": { severity: "info" },

  // text and image — content quality
  "text/overflow": { severity: "warning" },
  "text/shrunk": { severity: "info" },
  "text/unknown-font-metrics": { severity: "warning" },
  "image/distorted": { severity: "warning" },
  "image/alt-missing": { severity: "warning" },
  "image/orientation-uncompensated": { severity: "warning" },
} as const satisfies Record<string, CodeInfo>;

export type DiagnosticCode = keyof typeof DIAGNOSTIC_CODES;

export function isDiagnosticCode(value: unknown): value is DiagnosticCode {
  return typeof value === "string" && Object.hasOwn(DIAGNOSTIC_CODES, value);
}
