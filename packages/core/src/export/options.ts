import { z } from "zod";
import { DEFAULT_ASSET_LIMITS } from "../assets/limits.ts";
import type { AssetLimits } from "../assets/types.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import { parseLimits } from "../schema/limit_options.ts";
import { parseOptions } from "../schema/options.ts";
import { text } from "../schema/primitives.ts";

/** Longest `ExportOptions.title`; the string rules are those of any deck string (01-canonical.md). */
export const MAX_TITLE_LENGTH = 2000;

/** Default `timestamp`: the creation and modification time never comes from the clock. */
export const DEFAULT_TIMESTAMP = "2000-01-01T00:00:00Z";

export const ExportOptionsSchema = z.strictObject({
  /** Title in the file properties. */
  title: text(MAX_TITLE_LENGTH).optional(),
  /** Creation and modification time in the file properties, ISO 8601 with `Z` or an offset. */
  timestamp: z.iso.datetime({ offset: true }).optional(),
  /** Checked by `parseLimits` against the names of `AssetLimits`. */
  assetLimits: z.unknown().optional(),
});

/** Options of `exportPptx` (06-export.md, API). */
export type ExportOptions = Omit<z.infer<typeof ExportOptionsSchema>, "assetLimits"> & {
  /**
   * Limits of the gate the store was created with; the asset bytes are verified with them
   * (02-assets.md, "Сверка с байтами"). Default `DEFAULT_ASSET_LIMITS`.
   */
  assetLimits?: Partial<AssetLimits>;
};

export interface ResolvedExportOptions {
  readonly title: string | undefined;
  readonly timestamp: string;
  readonly assetLimits: AssetLimits;
}

/**
 * Validates the options like any input (`schema/options.ts`): `schema/*` diagnostics whose
 * paths point into the options object, marked with `data.source = "options"`. Throws
 * `TypeError` if `options` is neither `undefined` nor an object (caller bug).
 */
export function resolveOptions(
  options: unknown,
): { options: ResolvedExportOptions } | { diagnostics: Diagnostic[] } {
  const parsed = parseOptions("exportPptx", ExportOptionsSchema, options);
  if (!parsed.ok) return { diagnostics: parsed.diagnostics };
  const assetLimits = parseLimits(DEFAULT_ASSET_LIMITS, parsed.value.assetLimits, ["assetLimits"]);
  if (!assetLimits.ok) return { diagnostics: assetLimits.diagnostics };
  return {
    options: {
      title: parsed.value.title,
      timestamp: parsed.value.timestamp ?? DEFAULT_TIMESTAMP,
      assetLimits: assetLimits.value,
    },
  };
}
