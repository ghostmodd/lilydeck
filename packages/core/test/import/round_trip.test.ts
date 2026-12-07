/**
 * G2 (00-overview.md; 05-import.md, "Критерии приёмки"): for any valid deck `d` in normal
 * form, `normalize(importPptx(exportPptx(d)))` equals `d` without provenance labels.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportPptx } from "../../src/export/index.ts";
import imageReference from "../../src/features/image/fixtures/image.deck.json" with { type: "json" };
import withAssets from "../../src/features/image/fixtures/with_assets.deck.json" with { type: "json" };
import shapeReference from "../../src/features/shape/fixtures/shape.deck.json" with { type: "json" };
import tableReference from "../../src/features/table/fixtures/table.deck.json" with { type: "json" };
import { importPptx } from "../../src/import/index.ts";
import { normalize } from "../../src/normalize.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { arbDeck } from "../support/arbitraries.ts";
import { POOL_PICTURES, fixtureStore, storeWith, withRealAssets } from "../support/export.ts";
import { canonicalExampleDeck } from "../support/spec_examples.ts";
import type { AssetStore } from "../../src/assets/types.ts";

/** `d` in normal form without the provenance labels `template`, `layout`, `slot`. */
function withoutProvenance(deck: Deck): Deck {
  const { template: _template, ...rest } = normalize(deck);
  return {
    ...rest,
    slides: rest.slides.map(({ layout: _layout, ...slide }) => ({
      ...slide,
      elements: slide.elements.map(({ slot: _slot, ...element }) => element),
    })),
  } as Deck;
}

async function roundTrip(deck: Deck, store: AssetStore): Promise<Deck> {
  const exported = await exportPptx(deck, store);
  if (!exported.ok) throw new Error(`export failed: ${JSON.stringify(exported.diagnostics)}`);
  const imported = await importPptx(exported.value);
  if (!imported.ok) throw new Error(`import failed: ${JSON.stringify(imported.diagnostics)}`);
  return normalize(imported.value.deck);
}

describe("import: round-trip (G2)", () => {
  it("05 G2: table reference deck (merges by rows and columns, fills, borders, alignment)", async () => {
    const deck = tableReference as Deck;
    expect(await roundTrip(deck, await fixtureStore())).toEqual(withoutProvenance(deck));
  });

  it("05 G2: shape reference deck", async () => {
    const deck = shapeReference as Deck;
    expect(await roundTrip(deck, await fixtureStore())).toEqual(withoutProvenance(deck));
  });

  it("05 G2: image reference deck with pool pictures", async () => {
    const { store, refs } = await storeWith(POOL_PICTURES);
    const deck = withRealAssets(imageReference as Deck, refs);
    expect(await roundTrip(deck, store)).toEqual(withoutProvenance(deck));
  });

  it("05 G2: image deck with real assets", async () => {
    const deck = withAssets as Deck;
    expect(await roundTrip(deck, await fixtureStore())).toEqual(withoutProvenance(deck));
  });

  it("05 G2: example of 01-canonical.md with a real picture", async () => {
    const { store, refs } = await storeWith(POOL_PICTURES);
    const deck = withRealAssets(canonicalExampleDeck(), refs);
    expect(await roundTrip(deck, store)).toEqual(withoutProvenance(deck));
  });

  it("05 G2: random decks", { timeout: 120_000 }, async () => {
    const { store, refs } = await storeWith(POOL_PICTURES);
    await fc.assert(
      fc.asyncProperty(arbDeck(), async (random) => {
        const deck = normalize(withRealAssets(random, refs));
        expect(await roundTrip(deck, store)).toEqual(withoutProvenance(deck));
      }),
      { numRuns: 100 },
    );
  });
});
