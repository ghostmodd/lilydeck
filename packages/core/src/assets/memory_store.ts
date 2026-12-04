import { optionsObject } from "../schema/options.ts";
import { admitAsset } from "./gate.ts";
import type { AssetGateOptions, AssetStore } from "./types.ts";

/**
 * In-memory asset store (02-assets.md, "Хранилище"). `put` passes the bytes through the
 * gate with `options`; the same bytes give the same id and are stored once. Stored bytes
 * are private: `put` keeps the gate's own copy and `get` returns a copy.
 *
 * The contents of `options` are checked by the gate on every `put`, which reports them as
 * `schema/*` diagnostics with `data.source = "options"` (this function has no `Result`).
 * Throws `TypeError` at once if `options` is neither `undefined` nor an object (caller bug).
 */
export function createMemoryAssetStore(options?: AssetGateOptions): AssetStore {
  optionsObject("createMemoryAssetStore", options);
  const assets = new Map<string, Uint8Array>();
  return {
    async put(bytes) {
      const admitted = await admitAsset(bytes, options);
      if (!admitted.ok) return admitted;
      const { ref, bytes: cleaned } = admitted.value;
      if (!assets.has(ref.id)) assets.set(ref.id, cleaned);
      return { ok: true, value: ref, diagnostics: admitted.diagnostics };
    },
    async get(id) {
      return assets.get(id)?.slice();
    },
    async has(id) {
      return assets.has(id);
    },
  };
}
