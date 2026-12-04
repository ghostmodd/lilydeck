import type { Result } from "../diagnostics/types.ts";
import type { AssetMeta } from "../schema/asset.ts";

/**
 * Asset store contract (02-assets.md, "Хранилище"). The gate is `admitAsset` (`gate.ts`),
 * the in-memory store `createMemoryAssetStore` (`memory_store.ts`). Every store calls the
 * same gate.
 */

export interface AssetRef {
  id: string;
  meta: AssetMeta;
}

export interface AssetStore {
  /** Passes the bytes through the gate and stores the result. */
  put(bytes: Uint8Array): Promise<Result<AssetRef>>;
  get(id: string): Promise<Uint8Array | undefined>;
  has(id: string): Promise<boolean>;
}

export interface AssetLimits {
  /** Default 20 MiB. */
  maxBytes: number;
  /** Default 50 000 000. */
  maxPixels: number;
  /** Default 30 000. */
  maxDimension: number;
}

/** Optional host converter: turns an unsupported format into PNG, JPEG or GIF. */
export interface ImageProcessor {
  convert(bytes: Uint8Array): Promise<Uint8Array | undefined>;
}

export interface AssetGateOptions {
  limits?: Partial<AssetLimits>;
  processor?: ImageProcessor;
}
