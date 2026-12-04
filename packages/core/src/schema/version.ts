/**
 * Format version written and read by this package. Before 1.0 the package `0.<n>`
 * reads and writes only `"0.<n>"` (09-extensibility.md, decision R3/R5). The spec
 * describes the final `"1.0"`; see decisions.md I1.
 */
export const FORMAT_VERSION = "0.1";

export type FormatVersion = typeof FORMAT_VERSION;

/** Shape of any version string: `"<major>.<minor>"`. */
export const VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
