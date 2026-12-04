import {
  DEFAULT_JSON_LIMITS,
  DEFAULT_ZIP_LIMITS,
  type JsonLimits,
  type ZipLimits,
} from "../schema/limit_options.ts";

/**
 * Limits `unpackBundle` applies: the archive limits of `ImportLimits` plus the two that
 * apply only to `.lilideck` (08-security.md, "Лимиты"). The option itself accepts any
 * `Partial<ImportLimits>` (02-assets.md); names that do not apply to a container are
 * validated and ignored.
 */
export type BundleLimits = ZipLimits & JsonLimits;

export const DEFAULT_BUNDLE_LIMITS: Readonly<BundleLimits> = Object.freeze({
  ...DEFAULT_ZIP_LIMITS,
  ...DEFAULT_JSON_LIMITS,
});
