/**
 * The short record of a slide (14-mcp.md, "Сводка слайда"): what `slide_list` lists, and what
 * `deck_create` and `deck_apply` return for added and changed slides instead of their text
 * (decision M26). The title comes from the core's `texts`, so the server knows no element
 * type by name.
 */
import { outline, texts, type Deck } from "lilideck";
import { z } from "zod";

export interface SlideSummary {
  id: string;
  /** Position in the deck, from 0. */
  index: number;
  layout?: string;
  title?: string;
  /** Number of elements by type, slot elements included. */
  elements?: Record<string, number>;
  notes?: true;
  /** Length of the slide in `deck_outline`. */
  chars: number;
}

export const SlideSummaryOut = z.strictObject({
  id: z.string(),
  index: z.number().int().nonnegative(),
  layout: z.string().optional(),
  title: z.string().optional(),
  elements: z.record(z.string(), z.number().int().positive()).optional(),
  notes: z.literal(true).optional(),
  chars: z.number().int().positive(),
});

/** Longest title, in code points. */
export const TITLE_LENGTH = 120;

/** One line of at most `TITLE_LENGTH` code points; a longer one ends with an ellipsis. */
function titleLine(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  const points = Array.from(line);
  return points.length <= TITLE_LENGTH ? line : `${points.slice(0, TITLE_LENGTH - 1).join("")}…`;
}

/**
 * Summaries of the slides with the given ids, in deck order; of all slides without `ids`.
 * The title is the text of the element with the role `title`, otherwise the first text of
 * the slide.
 */
export function slideSummaries(deck: Deck, ids?: ReadonlySet<string>): SlideSummary[] {
  const titles = new Map<string, string>();
  const fallbacks = new Map<string, string>();
  for (const place of texts(deck)) {
    if (place.element === undefined) continue;
    if (place.role === "title" && !titles.has(place.slide)) titles.set(place.slide, place.text);
    if (!fallbacks.has(place.slide)) fallbacks.set(place.slide, place.text);
  }
  const outlined = outline(deck).slides;
  return deck.slides.flatMap((slide, index) => {
    if (ids !== undefined && !ids.has(slide.id)) return [];
    const title = titles.get(slide.id) ?? fallbacks.get(slide.id);
    const counts = new Map<string, number>();
    for (const element of slide.elements) {
      counts.set(element.type, (counts.get(element.type) ?? 0) + 1);
    }
    const summary: SlideSummary = {
      id: slide.id,
      index,
      ...(slide.layout === undefined ? {} : { layout: slide.layout }),
      ...(title === undefined ? {} : { title: titleLine(title) }),
      ...(counts.size === 0 ? {} : { elements: Object.fromEntries(counts) }),
      ...(slide.notes === undefined ? {} : { notes: true as const }),
      chars: JSON.stringify(outlined[index]).length,
    };
    return [summary];
  });
}
