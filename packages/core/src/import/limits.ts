/**
 * Limits of the protective layer (08-security.md, "Лимиты"): the archive limits of
 * `internal/zip`, the XML limits of `internal/xml`, slides, elements and the two
 * `.lilideck` JSON limits. Exceeding any limit fails the import. Defaults live in the root.
 */
export { DEFAULT_IMPORT_LIMITS, type ImportLimits } from "../schema/limit_options.ts";
