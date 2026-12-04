// F5 / CR1 / D2: exportPptx and packBundle verify asset bytes with the limits of the gate
// the store was created with, passed as `assetLimits` (02-assets.md, "Сверка с байтами").
import { describe, expect, it } from "vitest";
import { ascii, concat, PNG_SIGNATURE, pngChunk, pngHeader } from "../../test/support/images.ts";
import { createMemoryAssetStore } from "../assets/memory_store.ts";
import { DEFAULT_ASSET_LIMITS } from "../assets/limits.ts";
import type { AssetRef, AssetStore } from "../assets/types.ts";
import { packBundle } from "../bundle/pack.ts";
import type { Deck } from "../schema/deck.ts";
import { FORMAT_VERSION } from "../schema/version.ts";
import { exportPptx } from "./export_pptx.ts";

/** 8000 × 8000 = 64 Mpx, over the default `maxPixels`; the gate does not decode pixels. */
const HUGE_SIDE = 8000;
const largeLimits = { maxPixels: 100_000_000 };

async function largeAsset(): Promise<{ store: AssetStore; deck: Deck }> {
  expect(HUGE_SIDE * HUGE_SIDE).toBeGreaterThan(DEFAULT_ASSET_LIMITS.maxPixels);
  const png = concat(
    PNG_SIGNATURE,
    pngHeader(HUGE_SIDE, HUGE_SIDE),
    pngChunk("IDAT", ascii("x")),
    pngChunk("IEND", new Uint8Array(0)),
  );
  const store = createMemoryAssetStore({ limits: largeLimits });
  const put = await store.put(png);
  if (!put.ok) throw new Error(JSON.stringify(put.diagnostics));
  const ref: AssetRef = put.value;
  const deck = {
    version: FORMAT_VERSION,
    size: { w: 960, h: 540 },
    assets: { [ref.id]: ref.meta },
    slides: [
      {
        id: "s1",
        background: { color: "#FFFFFF" },
        elements: [{ id: "e1", type: "image", x: 0, y: 0, w: 100, h: 100, asset: ref.id }],
      },
    ],
  } as Deck;
  return { store, deck };
}

const errorCodes = (result: { diagnostics: readonly { code: string; severity: string }[] }) =>
  result.diagnostics.filter((d) => d.severity === "error").map((d) => d.code);

describe("F5/CR1/D2: export and bundle verify assets with the store's limits", () => {
  it("D2: exportPptx without assetLimits uses the defaults and rejects the asset", async () => {
    const { store, deck } = await largeAsset();
    expect(errorCodes(await exportPptx(deck, store))).toEqual(["asset/too-many-pixels"]);
  });

  it("CR1: exportPptx with the store's assetLimits accepts the asset", async () => {
    const { store, deck } = await largeAsset();
    const result = await exportPptx(deck, store, { assetLimits: largeLimits });
    expect(errorCodes(result)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("F5: packBundle without options uses the defaults; with assetLimits it packs", async () => {
    const { store, deck } = await largeAsset();
    expect(errorCodes(await packBundle(deck, store))).toEqual(["asset/too-many-pixels"]);
    const packed = await packBundle(deck, store, { assetLimits: largeLimits });
    expect(errorCodes(packed)).toEqual([]);
    expect(packed.ok).toBe(true);
  });

  it("CR1: invalid assetLimits are schema errors from the options, in both", async () => {
    const { store, deck } = await largeAsset();
    const bad = [{ maxPixels: 0 }, { maxPixels: Number.NaN }, { maxPixels: "5" }, { maxPx: 1 }];
    for (const assetLimits of bad) {
      const options = { assetLimits } as unknown as { assetLimits: { maxPixels: number } };
      for (const result of [
        await exportPptx(deck, store, options),
        await packBundle(deck, store, options),
      ]) {
        expect(result.ok, JSON.stringify(assetLimits)).toBe(false);
        expect(result.diagnostics.length).toBeGreaterThan(0);
        for (const d of result.diagnostics) {
          expect(d.code).toMatch(/^schema\//);
          expect(d.path).toMatch(/^\/assetLimits/);
          expect(d.data?.source).toBe("options");
        }
      }
    }
  });
});
