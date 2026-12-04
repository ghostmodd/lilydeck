// N3: unpackBundle observes an abort fired by a timer while it reads, parses, validates and
// normalizes deck.json, not only before the archive and between assets (05-import.md).
import { afterEach, describe, expect, it, vi } from "vitest";
import { storeWith } from "../../test/support/export.ts";
import { referencePng } from "../../test/support/images.ts";
import { createMemoryAssetStore, type AssetRef, type AssetStore } from "../assets/index.ts";
import type { Deck } from "../schema/deck.ts";
import { FORMAT_VERSION } from "../schema/version.ts";
import { packBundle, unpackBundle } from "./index.ts";

/**
 * A deck with `count` shapes (deck.json takes a few milliseconds to parse and validate)
 * and, given a picture, that picture as the background.
 */
function deckOf(count: number, picture?: AssetRef): Deck {
  return {
    version: FORMAT_VERSION,
    size: { w: 960, h: 540 },
    assets: picture === undefined ? {} : { [picture.id]: picture.meta },
    slides: [
      {
        id: "s1",
        background: picture === undefined ? { color: "#FFFFFF" } : { image: picture.id },
        elements: Array.from({ length: count }, (_, i) => ({
          id: `e${i + 1}`,
          type: "shape" as const,
          geometry: "rect" as const,
          x: 0,
          y: 0,
          w: 10,
          h: 10,
        })),
      },
    ],
  };
}

async function bundleOf(deck: Deck, store: AssetStore): Promise<Uint8Array> {
  const packed = await packBundle(deck, store);
  if (!packed.ok) throw new Error(JSON.stringify(packed.diagnostics));
  return packed.value;
}

/**
 * Without `MessageChannel`, `yieldToMacrotask` waits on a zero timer. Zero timers run in the
 * order they were set, so an abort timer set before a yield always fires before that yield
 * resumes: the tests do not depend on how the engine orders timers and messages.
 */
function yieldOnTimers(): void {
  vi.stubGlobal("MessageChannel", undefined);
}

describe("N3: abort while unpacking deck.json", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("N3: an abort scheduled before the call lands while deck.json is read and checked", async () => {
    const bytes = await bundleOf(deckOf(5000), createMemoryAssetStore());
    expect((await unpackBundle(bytes)).ok).toBe(true);
    const controller = new AbortController();
    yieldOnTimers();
    setTimeout(() => controller.abort(), 0);
    const result = await unpackBundle(bytes, { signal: controller.signal });
    expect(result.diagnostics.map((d) => d.code)).toEqual(["import/aborted"]);
  });

  it("N3: an abort after the last asset is observed before normalize", async () => {
    const { store, refs } = await storeWith([referencePng()]);
    const bytes = await bundleOf(deckOf(1, refs[0]), store);
    const controller = new AbortController();
    const memory = createMemoryAssetStore();
    const target: AssetStore = {
      put: async (data) => {
        const put = await memory.put(data);
        // Fires at the first yield after the last asset; a synchronous check never sees it.
        setTimeout(() => controller.abort(), 0);
        return put;
      },
      get: (id) => memory.get(id),
      has: (id) => memory.has(id),
    };
    yieldOnTimers();
    const result = await unpackBundle(bytes, { store: target, signal: controller.signal });
    expect(result.diagnostics.map((d) => d.code)).toEqual(["import/aborted"]);
  });
});
