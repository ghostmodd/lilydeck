import type { AssetLimits } from "./types.ts";

const MIB = 1024 * 1024;

/** Default limits of one image (02-assets.md, "Хранилище"). */
export const DEFAULT_ASSET_LIMITS: Readonly<AssetLimits> = Object.freeze({
  maxBytes: 20 * MIB,
  maxPixels: 50_000_000,
  maxDimension: 30_000,
});
