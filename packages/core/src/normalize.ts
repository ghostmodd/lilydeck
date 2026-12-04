import { DeckSchema, type Deck } from "./schema/deck.ts";
import { collectReferences, isRecord, normalizeBySchema } from "./schema/walk.ts";

/**
 * Returns the deck in normal form (01-canonical.md, "Точность и нормальная форма").
 * Pure and idempotent; ids and the order of slides and elements are kept.
 *
 * Rules 1–4 and 7 come from the canonical annotations of the schemas (precision,
 * rotation modulo, upper-case colors, defaults, run merging); rules 5–6 are applied
 * to the manifest here.
 *
 * Precondition: `deck` passed `validate` (or comes from the API). A value that is not a
 * deck at all throws `TypeError`; for another invalid deck the result is undefined
 * (decision I105).
 */
export function normalize(deck: Deck): Deck {
  if (!isRecord(deck) || !Array.isArray(deck.slides))
    throw new TypeError("normalize: deck must be a valid deck; run validate first.");
  return normalizeManifest(normalizeBySchema(DeckSchema, deck) as Deck);
}

/** Rule 5: drop unreferenced manifest entries. Rule 6: sort manifest keys ascending. */
function normalizeManifest(deck: Deck): Deck {
  if (!isRecord(deck.assets)) return deck;
  const used = new Set(
    collectReferences(DeckSchema, deck)
      .filter((ref) => ref.kind === "asset")
      .map((ref) => ref.id),
  );
  const assets = Object.fromEntries(
    Object.entries(deck.assets)
      .filter(([id, meta]) => used.has(id) && meta !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  return { ...deck, assets };
}
