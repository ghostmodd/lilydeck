/**
 * Decks changed directly in a store, for tests of tools that need a deck with pictures
 * while `deck_apply` is not under test.
 *
 * - `applyStored(store, deckId, ops)`: `apply` with the default template and the asset
 *   catalogue of the deck, then `update` (the way `deck_apply` does it); throws on failure.
 * - `pictureSlide(assetId)`: an `addSlide` of the `image-text` layout with the picture.
 * - `withoutLabels(deck)`: the deck in normal form without the provenance labels
 *   `template`, `layout`, `slot` (00-overview.md, G2).
 */
import { normalize, type Deck } from "lilydeck";
import { apply, defaultTemplate, type Op } from "lilydeck/semantic";
import type { DeckStore } from "../../src/types.ts";

export const storeContext = (principal = "anonymous") => ({
  principal: { id: principal },
  signal: new AbortController().signal,
});

export async function applyStored(
  store: DeckStore,
  deckId: string,
  ops: readonly Record<string, unknown>[],
  principal = "anonymous",
): Promise<Deck> {
  const context = storeContext(principal);
  const record = await store.get(deckId, context);
  if (record === undefined) throw new Error(`No deck ${deckId}.`);
  const refs = await store.listAssets(deckId, context);
  const applied = apply(record.deck, ops as readonly Op[], {
    template: defaultTemplate,
    assets: Object.fromEntries(refs.map((ref) => [ref.id, ref.meta])),
  });
  if (!applied.ok) throw new Error(JSON.stringify(applied.diagnostics));
  const updated = await store.update(
    deckId,
    { deck: applied.value.deck, expectedRevision: record.revision },
    context,
  );
  if (!updated.ok) throw new Error(`Update failed: ${updated.reason}.`);
  return updated.record.deck;
}

export const pictureSlide = (assetId: string, alt = "A picture") => ({
  op: "addSlide",
  layout: "image-text",
  slots: { title: "Picture", image: { asset: assetId, alt }, body: "Caption" },
});

export function withoutLabels(deck: Deck): unknown {
  const { template: _template, ...rest } = normalize(deck);
  return {
    ...rest,
    slides: rest.slides.map(({ layout: _layout, ...slide }) => ({
      ...slide,
      elements: slide.elements.map(({ slot: _slot, ...element }) => element),
    })),
  };
}
