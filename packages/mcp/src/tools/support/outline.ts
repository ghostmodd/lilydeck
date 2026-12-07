/**
 * Outline pieces of tool results (14-mcp.md, `deck_create`, `deck_apply`, `deck_outline`).
 * A slide counts as changed when its canonical form differs from the previous one; the
 * serializations are compared, the normal form makes them unambiguous.
 */
import { outline, type Deck, type Outline, type OutlineSlide } from "lilideck";

/** Outline of the slides with the given ids, in deck order; all slides without `ids`. */
export function outlineSlides(deck: Deck, ids?: ReadonlySet<string>): OutlineSlide[] {
  const slides = outline(deck).slides;
  return ids === undefined ? slides : slides.filter((slide) => ids.has(slide.id));
}

/** Slides added or changed by `after` (in its order) and slides it removed (in `before` order). */
export function changedSlides(before: Deck, after: Deck): { changed: string[]; removed: string[] } {
  const previous = new Map(before.slides.map((slide) => [slide.id, JSON.stringify(slide)]));
  const present = new Set(after.slides.map((slide) => slide.id));
  return {
    changed: after.slides
      .filter((slide) => previous.get(slide.id) !== JSON.stringify(slide))
      .map((slide) => slide.id),
    removed: before.slides.filter((slide) => !present.has(slide.id)).map((slide) => slide.id),
  };
}

/**
 * Assets referenced by outline slides: picture values (`asset`) and picture backgrounds
 * (`image`) that name an entry of the outline's asset map. Keys keep the map's order.
 */
export function referencedAssets(
  assets: Outline["assets"],
  slides: readonly unknown[],
): Outline["assets"] {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    for (const [key, inner] of Object.entries(value)) {
      if ((key === "asset" || key === "image") && typeof inner === "string") found.add(inner);
      else walk(inner);
    }
  };
  walk(slides);
  return Object.fromEntries(Object.entries(assets).filter(([id]) => found.has(id)));
}
