import { elementTexts } from "./features/index.ts";
import type { Deck } from "./schema/deck.ts";
import { isRecord } from "./schema/walk.ts";

/** One place of a deck that holds text (04-semantic.md, "Тексты"). */
export interface DeckText {
  slide: string;
  /** Position of the slide in the deck, from 0. */
  slideIndex: number;
  /** Absent for the notes of a slide. */
  element?: string;
  /** Labels of the element, when it has them. */
  slot?: string;
  role?: "title" | "body";
  /** JSON Pointer of the place in the deck: `/slides/2/elements/1/text`, `/slides/2/notes`. */
  path: string;
  /** Text without markup; `\n` between paragraphs. */
  text: string;
}

/**
 * Every place of a deck that holds text (04-semantic.md, "Тексты"): slides in deck order,
 * the elements of a slide in z-order through their feature outliners, then its notes. A
 * host searches the deck and builds a table of contents from it without reading the whole
 * outline. Places with nothing but whitespace are left out. Pure and deterministic.
 *
 * Precondition: `deck` passed `validate`, as for `outline`; a value without `slides`
 * throws `TypeError` (a caller bug, 10-diagnostics.md "Правила").
 */
export function texts(deck: Deck): DeckText[] {
  const input: unknown = deck;
  if (!isRecord(input) || !Array.isArray(input.slides)) {
    throw new TypeError("texts: deck must be a valid deck; run validate first.");
  }
  const found: DeckText[] = [];
  deck.slides.forEach((slide, slideIndex) => {
    const base = `/slides/${slideIndex}`;
    slide.elements.forEach((element, elementIndex) => {
      const role = "role" in element ? element.role : undefined;
      for (const place of elementTexts(element)) {
        if (place.text.trim() === "") continue;
        found.push({
          slide: slide.id,
          slideIndex,
          element: element.id,
          ...(element.slot === undefined ? {} : { slot: element.slot }),
          ...(role === undefined ? {} : { role }),
          path: `${base}/elements/${elementIndex}${place.path}`,
          text: place.text,
        });
      }
    });
    if (slide.notes !== undefined && slide.notes.trim() !== "") {
      found.push({ slide: slide.id, slideIndex, path: `${base}/notes`, text: slide.notes });
    }
  });
  return found;
}
