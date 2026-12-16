/**
 * Decks placed in a store directly, without the tools: built with the core (`apply` with
 * the default template) and stored with their pictures through `DeckStore.create`.
 *
 * ```ts
 * const pic = await picture(1);
 * const deckId = await seedDeck(store, [imageSlide(pic.ref.id)], { pictures: [pic] });
 * ```
 */
import { admitAsset, createDeck, type AssetMeta, type Deck } from "lilydeck";
import { apply, defaultTemplate } from "lilydeck/semantic";
import type { DeckStore, StoredAsset } from "../../src/types.ts";
import { makePng } from "./fixtures.ts";

export const storeContext = (principal = "anonymous") => ({
  principal: { id: principal },
  signal: new AbortController().signal,
});

export interface SeedOptions {
  pictures?: StoredAsset[];
  owner?: string;
  title?: string;
  /** `meta.template`; default `"default"`. */
  template?: string;
  /** `deck.template` of the canonical deck; absent by default. */
  deckTemplate?: string;
}

/** Stores the deck that `ops` build and returns its id. */
export async function seedDeck(
  store: DeckStore,
  ops: unknown[],
  options: SeedOptions = {},
): Promise<string> {
  const pictures = options.pictures ?? [];
  const assets: Record<string, AssetMeta> = Object.fromEntries(
    pictures.map((p) => [p.ref.id, p.ref.meta]),
  );
  const applied = apply(createDeck(), ops as never, { template: defaultTemplate, assets });
  if (!applied.ok) throw new Error(JSON.stringify(applied.diagnostics));
  const deck: Deck =
    options.deckTemplate === undefined
      ? applied.value.deck
      : { ...applied.value.deck, template: options.deckTemplate };
  const owner = options.owner ?? "anonymous";
  const record = await store.create(
    {
      deck,
      ...(options.title === undefined ? {} : { title: options.title }),
      template: options.template ?? "default",
      owner,
      assets: pictures,
    },
    storeContext(owner),
  );
  return record.id;
}

/** A picture that passed the gate; different `n` give different ids. */
export async function picture(n: number): Promise<StoredAsset> {
  const admitted = await admitAsset(makePng(4 + n, 3, [n * 40, 10, 10]));
  if (!admitted.ok) throw new Error("gate");
  return { ref: admitted.value.ref, bytes: admitted.value.bytes };
}

export const titleSlide = (title: string) => ({
  op: "addSlide",
  layout: "title",
  slots: { title },
});

export const imageSlide = (asset: string) => ({
  op: "addSlide",
  layout: "image-text",
  slots: { title: "Picture", image: { asset, alt: "A picture" } },
});
