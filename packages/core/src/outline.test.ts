import { describe, expect, it } from "vitest";
import { canonicalExampleDeck } from "../test/support/spec_examples.ts";
import type { ShapeElement } from "./features/shape/schema.ts";
import { outline } from "./outline.ts";
import { validate } from "./validate.ts";
import { FORMAT_VERSION } from "./schema/version.ts";

const ASSET = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";

describe("04: outline", () => {
  it("04: outline of the 01 example gives slot values in the vocabulary of setSlot", () => {
    expect(outline(canonicalExampleDeck())).toEqual({
      version: FORMAT_VERSION,
      size: { w: 960, h: 540 },
      template: "default",
      assets: { [ASSET]: { type: "image/png", width: 1200, height: 800 } },
      slides: [
        {
          id: "s1",
          layout: "image-text",
          background: { color: "#FFFFFF" },
          slots: {
            // The title is bold as a whole: that is the slot style, not markup.
            title: "Итоги квартала",
            image: { asset: ASSET, alt: "Команда на конференции" },
            body: ["Выручка выросла на 18%", "Отток снизился на **2 п.п.**"],
          },
          notes: "Начать с выручки, затем перейти к оттоку.",
        },
      ],
    });
  });

  it("04: elements without a slot label go to elements in z-order; a slot shape without text too", () => {
    const deck = canonicalExampleDeck();
    const elements = deck.slides[0]!.elements;
    const title = elements[0] as ShapeElement;
    delete title.slot;
    const body = elements[2] as ShapeElement;
    delete body.text;
    delete body.role;
    const projection = outline(deck).slides[0]!;
    expect(Object.keys(projection.slots!)).toEqual(["image"]);
    expect(projection.elements).toEqual([
      { id: "e1", type: "shape", geometry: "rect", role: "title", text: "**Итоги квартала**" },
      { id: "e3", type: "shape", geometry: "rect" },
    ]);
  });

  it("04: mixed emphasis is kept, emphasis of the whole text is dropped", () => {
    const deck = canonicalExampleDeck();
    const body = deck.slides[0]!.elements[2] as ShapeElement;
    for (const p of body.text!.paragraphs) for (const r of p.runs) r.italic = true;
    expect(outline(deck).slides[0]!.slots!.body).toEqual([
      "Выручка выросла на 18%",
      "Отток снизился на **2 п.п.**",
    ]);
  });

  it("04: the background is always present and the outline is deterministic", () => {
    const deck = canonicalExampleDeck();
    deck.slides[0]!.background = { image: ASSET };
    expect(outline(deck).slides[0]!.background).toEqual({ image: ASSET });
    expect(outline(deck)).toEqual(outline(structuredClone(deck)));
  });

  it("04: outline is several times shorter than canonical", () => {
    const deck = canonicalExampleDeck();
    expect(JSON.stringify(outline(deck)).length * 2).toBeLessThan(JSON.stringify(deck).length);
  });

  it("S-M3: a slot labelled __proto__ (a valid label) stays in the outline as data", () => {
    const deck = JSON.parse(
      JSON.stringify(canonicalExampleDeck()).replace('"slot":"title"', '"slot":"__proto__"'),
    ) as ReturnType<typeof canonicalExampleDeck>;
    expect(validate(deck).ok).toBe(true);
    const slots = outline(deck).slides[0]!.slots!;
    expect(Object.getPrototypeOf(slots)).toBe(Object.prototype);
    expect(Object.keys(slots)).toEqual(["__proto__", "image", "body"]);
    expect(Object.getOwnPropertyDescriptor(slots, "__proto__")?.value).toBe("Итоги квартала");
    expect(JSON.stringify(slots)).toContain('"__proto__":"Итоги квартала"');
  });

  it("S-M3: slot labels that name Object.prototype members are ordinary keys", () => {
    const deck = JSON.parse(
      JSON.stringify(canonicalExampleDeck())
        .replace('"slot":"title"', '"slot":"constructor"')
        .replace('"slot":"body"', '"slot":"toString"'),
    ) as ReturnType<typeof canonicalExampleDeck>;
    const slots = outline(deck).slides[0]!.slots!;
    expect(Object.keys(slots)).toEqual(["constructor", "image", "toString"]);
    expect(slots.constructor).toBe("Итоги квартала");
  });
});
