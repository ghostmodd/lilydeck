import { createMemoryAssetStore } from "../../src/assets/memory_store.ts";
import type { AssetRef, AssetStore } from "../../src/assets/types.ts";
import type { AssetMeta } from "../../src/schema/asset.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { FIXTURE_PICTURES, makePng } from "./png.ts";

export type StoredPicture = AssetRef;

/** A memory store holding `pictures`; returns their refs in the same order. */
export async function storeWith(
  pictures: readonly Uint8Array[],
): Promise<{ store: AssetStore; refs: StoredPicture[] }> {
  const store = createMemoryAssetStore();
  const refs: StoredPicture[] = [];
  for (const bytes of pictures) {
    const put = await store.put(bytes);
    if (!put.ok) throw new Error(JSON.stringify(put.diagnostics));
    refs.push(put.value);
  }
  return { store, refs };
}

/** Store with the pictures of `features/image/fixtures/with_assets.deck.json`. */
export async function fixtureStore(): Promise<AssetStore> {
  const { store } = await storeWith([FIXTURE_PICTURES.quadrants(), FIXTURE_PICTURES.gradient()]);
  return store;
}

/** Three small distinct pictures for random decks. */
export const POOL_PICTURES = [
  makePng(4, 3, () => [255, 0, 0]),
  makePng(3, 4, () => [0, 128, 0]),
  makePng(5, 5, () => [0, 0, 255]),
];

/**
 * Replaces the made-up assets of a random deck (`arbDeck`) with real pictures from `pool`,
 * so that `exportPptx` can fetch and verify them. Asset ids are 32 hex characters and
 * cannot collide with other strings of the deck.
 */
export function withRealAssets(deck: Deck, pool: readonly StoredPicture[]): Deck {
  let json = JSON.stringify(deck);
  const assets: Record<string, AssetMeta> = {};
  Object.keys(deck.assets).forEach((fake, i) => {
    const real = pool[i % pool.length];
    if (real === undefined) throw new Error("empty pool");
    json = json.replaceAll(`"${fake}"`, `"${real.id}"`);
    assets[real.id] = real.meta;
  });
  return { ...(JSON.parse(json) as Deck), assets };
}
