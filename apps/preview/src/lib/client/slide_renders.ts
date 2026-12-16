import type { AssetMeta, Deck, Slide } from "lilydeck";

/** Asset URL hook of `renderSlide` (07-render.md). */
export type AssetUrl = (id: string, meta: AssetMeta) => string | undefined;

/** `renderSlide` of `lilydeck/render`, passed in so this module stays free of the render entry. */
export type RenderSlide = (deck: Deck, slideId: string, assetUrl: AssetUrl) => string;

export interface SlideRender {
  id: string;
  html: string;
}

interface Entry {
  slide: Slide;
  w: number;
  h: number;
  /** Every asset the render asked for, with the manifest entry and URL it got. */
  assets: { id: string; meta: AssetMeta; url: string | undefined }[];
  html: string;
}

/**
 * Renders of the slides of a deck, kept between deck changes. Decks are immutable, so a
 * slide object that did not change keeps its render as long as the slide size and the
 * assets it showed are the same; only new or changed slides are rendered again.
 *
 * Inside a `$derived`, a call reads the asset URLs of every slide through `url`, so the
 * derivation still reruns when a picture's URL becomes ready.
 */
export class SlideRenders {
  readonly #entries = new Map<string, Entry>();
  readonly #render: RenderSlide;
  readonly #url: (id: string) => string | undefined;

  constructor(render: RenderSlide, url: (id: string) => string | undefined) {
    this.#render = render;
    this.#url = url;
  }

  of(deck: Deck): SlideRender[] {
    const renders = deck.slides.map((slide) => ({ id: slide.id, html: this.#html(deck, slide) }));
    const ids = new Set(renders.map((render) => render.id));
    for (const id of this.#entries.keys()) if (!ids.has(id)) this.#entries.delete(id);
    return renders;
  }

  #html(deck: Deck, slide: Slide): string {
    const cached = this.#entries.get(slide.id);
    if (cached && this.#fresh(cached, deck, slide)) return cached.html;
    const assets: Entry["assets"] = [];
    const html = this.#render(deck, slide.id, (id, meta) => {
      const url = this.#url(id);
      assets.push({ id, meta, url });
      return url;
    });
    this.#entries.set(slide.id, { slide, w: deck.size.w, h: deck.size.h, assets, html });
    return html;
  }

  #fresh(entry: Entry, deck: Deck, slide: Slide): boolean {
    if (entry.slide !== slide || entry.w !== deck.size.w || entry.h !== deck.size.h) return false;
    // Reads every URL, not just up to the first change: each read is a reactive dependency.
    let fresh = true;
    for (const asset of entry.assets) {
      if (this.#url(asset.id) !== asset.url) fresh = false;
      if (!sameMeta(deck.assets[asset.id], asset.meta)) fresh = false;
    }
    return fresh;
  }
}

function sameMeta(a: AssetMeta | undefined, b: AssetMeta): boolean {
  if (a === b) return true;
  if (a === undefined) return false;
  const keys = Object.keys(a) as (keyof AssetMeta)[];
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
