import { describe, expect, it } from "vitest";
import { canonicalExampleDeck } from "../test/support/spec_examples.ts";
import chartReference from "./features/chart/fixtures/chart.deck.json" with { type: "json" };
import imageReference from "./features/image/fixtures/image.deck.json" with { type: "json" };
import shapeReference from "./features/shape/fixtures/shape.deck.json" with { type: "json" };
import tableReference from "./features/table/fixtures/table.deck.json" with { type: "json" };
import { plainText } from "./internal/text/plain.ts";
import type { Deck } from "./schema/deck.ts";
import type { TextBody } from "./schema/text.ts";
import { texts } from "./texts.ts";

const REFERENCES = {
  shape: shapeReference,
  image: imageReference,
  table: tableReference,
  chart: chartReference,
} as unknown as Record<string, Deck>;

/** The value a JSON Pointer names in a document. */
function at(document: unknown, path: string): unknown {
  return path
    .split("/")
    .slice(1)
    .reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], document);
}

describe("04: texts", () => {
  it("04: texts of the 01 example lists the title, the alt text, the list and the notes in order", () => {
    expect(texts(canonicalExampleDeck())).toEqual([
      {
        slide: "s1",
        slideIndex: 0,
        element: "e1",
        slot: "title",
        role: "title",
        path: "/slides/0/elements/0/text",
        text: "Итоги квартала",
      },
      {
        slide: "s1",
        slideIndex: 0,
        element: "e2",
        slot: "image",
        path: "/slides/0/elements/1/alt",
        text: "Команда на конференции",
      },
      {
        slide: "s1",
        slideIndex: 0,
        element: "e3",
        slot: "body",
        role: "body",
        path: "/slides/0/elements/2/text",
        // Markup is dropped: "2 п.п." is bold in the deck.
        text: "Выручка выросла на 18%\nОтток снизился на 2 п.п.",
      },
      {
        slide: "s1",
        slideIndex: 0,
        path: "/slides/0/notes",
        text: "Начать с выручки, затем перейти к оттоку.",
      },
    ]);
  });

  it.each(Object.keys(REFERENCES))(
    "04: every path of the %s reference deck names the place the text was taken from",
    (type) => {
      const deck = REFERENCES[type] as Deck;
      const found = texts(deck);
      expect(found.length).toBeGreaterThan(0);
      for (const place of found) {
        const value = at(deck, place.path);
        expect(typeof value === "string" ? value : plainText(value as TextBody), place.path).toBe(
          place.text,
        );
        expect(deck.slides[place.slideIndex]?.id).toBe(place.slide);
      }
    },
  );

  it("04: a table gives one place per cell with text, covered and empty positions none", () => {
    const places = texts(REFERENCES.table as Deck).filter((place) => place.slideIndex === 0);
    expect(
      places.map((place) => [place.path.replace("/slides/0/elements/0", ""), place.text]),
    ).toEqual([
      ["/rows/0/cells/0/text", "Region"],
      ["/rows/0/cells/2/text", "Q1"],
      ["/rows/0/cells/3/text", "Q2"],
      ["/rows/1/cells/0/text", "North"],
      ["/rows/1/cells/1/text", "East"],
      ["/rows/1/cells/2/text", "10"],
      ["/rows/1/cells/3/text", "12"],
      ["/rows/2/cells/2/text", "8"],
      ["/rows/2/cells/3/text", "9"],
      ["/rows/3/cells/0/text", "Total"],
      ["/rows/3/cells/1/text", "39 units"],
    ]);
  });

  it("04: a chart gives its title, categories, series names and axis titles, and nothing else", () => {
    const places = texts(REFERENCES.chart as Deck).filter((place) => place.slideIndex === 0);
    expect(
      places.map((place) => [place.path.replace("/slides/0/elements/0", ""), place.text]),
    ).toEqual([
      ["/title", "Revenue & costs <by quarter>"],
      ["/categories/0", "Q1"],
      ["/categories/1", "Q2"],
      ["/categories/2", "Q3"],
      ["/categories/3", "Q4"],
      ["/series/0/name", "2025"],
      ["/series/1/name", "2026"],
      ["/categoryAxisTitle", "Quarter"],
      ["/valueAxisTitle", 'Million "USD"'],
    ]);
    // Enum values, colors, fonts and asset ids are not text.
    const all = Object.values(REFERENCES).flatMap((deck) => texts(deck).map((place) => place.text));
    for (const value of ["bar", "bottom", "rect", "Arial"]) expect(all).not.toContain(value);
    expect(all.some((value) => /^#[0-9A-F]{6}$/.test(value) || /^[0-9a-f]{32}$/.test(value))).toBe(
      false,
    );
  });

  it("04: a place with nothing but whitespace is left out; the result is deterministic", () => {
    const deck = canonicalExampleDeck();
    deck.slides[0]!.notes = " \n ";
    (deck.slides[0]!.elements[1] as { alt?: string }).alt = " ";
    expect(texts(deck).map((place) => place.path)).toEqual([
      "/slides/0/elements/0/text",
      "/slides/0/elements/2/text",
    ]);
    expect(texts(deck)).toEqual(texts(structuredClone(deck)));
  });

  it("04: a value that is not a deck is a caller bug", () => {
    expect(() => texts({} as Deck)).toThrow(TypeError);
    expect(() => texts(null as unknown as Deck)).toThrow("run validate first");
  });
});
