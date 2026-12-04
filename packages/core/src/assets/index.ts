// Asset layer (02-assets.md): gate, cleaning walkers, byte verification, in-memory store.
// Internal barrel for the import, export and bundle modules; the public part is
// re-exported from `src/index.ts`.
export type {
  AssetGateOptions,
  AssetLimits,
  AssetRef,
  AssetStore,
  ImageProcessor,
} from "./types.ts";
export { DEFAULT_ASSET_LIMITS } from "./limits.ts";
export { admitAsset } from "./gate.ts";
export type { AdmittedAsset } from "./gate.ts";
export { compareAssetRef, verifyAssetBytes } from "./verify.ts";
export { createMemoryAssetStore } from "./memory_store.ts";
export { assetExtension, detectFormat, IMAGE_FORMATS } from "./formats.ts";
export type { ImageFormat, RemovedMetadata } from "./format.ts";
