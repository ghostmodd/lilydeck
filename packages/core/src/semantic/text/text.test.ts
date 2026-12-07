import { describe, expect, it } from "vitest";
import { createDeck } from "../../create_deck.ts";
import type { Diagnostic } from "../../diagnostics/types.ts";
import type { Paragraph, Run, TextBody } from "../../schema/text.ts";
import { sampleItems, sampleText, type Language } from "../../../test/support/sample_text.ts";
import { apply, type ApplyContext } from "../apply.ts";
import type { Op } from "../ops/schema.ts";
import type { TextSlot } from "../slots/text.ts";
import { defaultTemplate } from "../template/default_template.ts";
import { ARIAL_UNITS_PER_EM } from "../../internal/text/arial_widths.ts";
import { estimateTextHeight } from "./estimate.ts";
import { defaultMeasurer, type TextMeasurer } from "./measure.ts";

const style = { font: "Arial", size: 10, bold: false, italic: false };
const run = (text: string, extra: Partial<Run> = {}): Run => ({
  text,
  font: "Arial",
  size: 10,
  color: "#000000",
  ...extra,
});
const body = (paragraphs: Paragraph[], extra: Partial<TextBody> = {}): TextBody => ({
  paragraphs,
  inset: { l: 0, t: 0, r: 0, b: 0 },
  ...extra,
});
/** Every character 1 pt wide: line breaking becomes easy to count. */
const monospace: TextMeasurer = { width: (text) => [...text].length, knows: () => true };
const LINE = 10 * 1.2;

describe("04: default text measurer", () => {
  it("04: widths come from the Arial table for Latin and Cyrillic, regular and bold", () => {
    expect(defaultMeasurer.width("a", style)).toBeCloseTo((1139 / ARIAL_UNITS_PER_EM) * 10, 10);
    expect(defaultMeasurer.width("W", style)).toBeCloseTo((1933 / ARIAL_UNITS_PER_EM) * 10, 10);
    expect(defaultMeasurer.width("b", { ...style, bold: true })).toBeCloseTo(
      (1251 / ARIAL_UNITS_PER_EM) * 10,
      10,
    );
    expect(defaultMeasurer.width("Ж", style)).toBeGreaterThan(0);
    expect(defaultMeasurer.width("ab", style)).toBeCloseTo(
      defaultMeasurer.width("a", style) + defaultMeasurer.width("b", style),
      10,
    );
  });

  it("04: characters outside the table are 1 em for ideographs and 0.6 em otherwise", () => {
    expect(defaultMeasurer.width("漢", style)).toBe(10);
    expect(defaultMeasurer.width("😀", style)).toBeCloseTo(6, 10);
  });

  it("04: the estimator knows Arial and its metric clones only", () => {
    expect(defaultMeasurer.knows("Arial")).toBe(true);
    expect(defaultMeasurer.knows("liberation sans")).toBe(true);
    expect(defaultMeasurer.knows("Times New Roman")).toBe(false);
  });
});

describe("04: height estimate", () => {
  const height = (b: TextBody, width = 100) => estimateTextHeight(b, width, monospace);

  it("04: one line is size × LINE_HEIGHT × lineSpacing, plus insets and paragraph spacing", () => {
    expect(height(body([{ runs: [run("abc")] }]))).toBeCloseTo(LINE, 10);
    expect(
      height(
        body([{ runs: [run("abc")], lineSpacing: 1.5, spaceBefore: 2, spaceAfter: 3 }], {
          inset: { l: 0, t: 4, r: 0, b: 6 },
        }),
      ),
    ).toBeCloseTo(LINE * 1.5 + 2 + 3 + 4 + 6, 10);
  });

  it("04: lines break greedily at spaces; the line height follows the largest run", () => {
    expect(height(body([{ runs: [run("aaaa bbbb cccc")] }]), 8)).toBeCloseTo(3 * LINE, 10);
    expect(height(body([{ runs: [run("aaaa bbbb cccc")] }]), 9)).toBeCloseTo(2 * LINE, 10);
    expect(height(body([{ runs: [run("aaaa bbbb")] }]), 9)).toBeCloseTo(LINE, 10);
    expect(height(body([{ runs: [run("aaaa "), run("bbbb", { size: 20 })] }]), 6)).toBeCloseTo(
      LINE + 20 * 1.2,
      10,
    );
  });

  it("04: \\n breaks a line, hyphens allow a break, a long word breaks between characters", () => {
    expect(height(body([{ runs: [run("a\nb")] }]))).toBeCloseTo(2 * LINE, 10);
    expect(height(body([{ runs: [run("a\n")] }]))).toBeCloseTo(2 * LINE, 10);
    expect(height(body([{ runs: [run("well-known")] }]), 6)).toBeCloseTo(2 * LINE, 10);
    expect(height(body([{ runs: [run("abcdefghij")] }]), 4)).toBeCloseTo(3 * LINE, 10);
  });

  it("04: the list indent and the side insets reduce the available width", () => {
    const item = { runs: [run("aaaa bbbb")], list: "bullet" as const };
    expect(height(body([item]), 9 + 24)).toBeCloseTo(LINE, 10);
    expect(height(body([item]), 9 + 23)).toBeCloseTo(2 * LINE, 10);
    expect(height(body([{ ...item, level: 1 }]), 9 + 48)).toBeCloseTo(LINE, 10);
    expect(
      height(body([{ runs: [run("aaaa bbbb")] }], { inset: { l: 5, t: 0, r: 5, b: 0 } }), 18),
    ).toBeCloseTo(2 * LINE, 10);
  });

  it("04: wrap false keeps a paragraph on one line", () => {
    expect(height(body([{ runs: [run("aaaa bbbb cccc")] }], { wrap: false }), 5)).toBeCloseTo(
      LINE,
      10,
    );
  });

  it("04: an empty paragraph is one line of its run size", () => {
    expect(height(body([{ runs: [run("", { size: 30 })] }]))).toBeCloseTo(30 * 1.2, 10);
  });
});

const at = (diagnostics: readonly Diagnostic[], path: string) =>
  diagnostics.filter((d) => d.path === path).map((d) => d.code);

function addSlide(layout: string, slots: Record<string, unknown>, context: ApplyContext = {}) {
  return apply(createDeck(), [{ op: "addSlide", layout, slots } as Op], {
    template: defaultTemplate,
    ...context,
  });
}

describe("04: fitting rule", () => {
  it("04: text that fits keeps its nominal size and gives no diagnostic", () => {
    const result = addSlide("title-content", { title: "Short", body: "One line." });
    expect(result.diagnostics).toEqual([]);
  });

  it("04: with fit, the size shrinks by 1 until the text fits, reported as text/shrunk", () => {
    const result = addSlide("title-content", {
      title: "A title that is clearly longer than one single line of thirty points allows",
      body: "x",
    });
    const shrunk = result.diagnostics.find((d) => d.code === "text/shrunk")!;
    expect(shrunk.path).toBe("/0/slots/title");
    expect(shrunk.data).toEqual({ from: 30, to: expect.any(Number) });
    const to = shrunk.data!.to as number;
    expect(to).toBeLessThan(30);
    expect(to).toBeGreaterThanOrEqual(22);
    const title = result.ok && result.value.deck.slides[0]!.elements[0]!;
    expect(title && title.type === "shape" && title.text!.paragraphs[0]!.runs[0]!.size).toBe(to);
  });

  it("04: text that does not fit at minSize is set at minSize and gives text/overflow with the ratio", () => {
    const result = addSlide("title-content", { title: "T", body: sampleText(3000, "en") });
    expect(at(result.diagnostics, "/0/slots/body")).toEqual(["text/shrunk", "text/overflow"]);
    const overflow = result.diagnostics.find((d) => d.code === "text/overflow")!;
    expect(overflow.data!.ratio).toBeGreaterThan(1);
    expect(result.ok).toBe(true);
    const element = result.ok ? result.value.deck.slides[0]!.elements[1] : undefined;
    expect(element?.type === "shape" && element.text!.paragraphs[0]!.runs[0]!.size).toBe(14);
  });

  it("04: a slot without fit only reports text/overflow and keeps the size", () => {
    const result = addSlide("quote", { quote: "Q", author: sampleText(300, "en") });
    expect(at(result.diagnostics, "/0/slots/author")).toEqual(["text/overflow"]);
  });

  it("04: an unknown font gives text/unknown-font-metrics once per batch", () => {
    const template = structuredClone(defaultTemplate);
    template.theme.fonts.body = "Comic Neue";
    const result = apply(
      createDeck(),
      [
        { op: "addSlide", layout: "title-content", slots: { title: "A", body: "b" } },
        { op: "addSlide", layout: "title-content", slots: { title: "A", body: "b" } },
      ],
      { template },
    );
    expect(result.diagnostics.map((d) => `${d.code} ${d.path}`)).toEqual([
      "text/unknown-font-metrics /0/slots/body",
    ]);
  });

  it("04: a host measurer from the context replaces the estimator", () => {
    const wide: TextMeasurer = { width: (text) => [...text].length * 1000, knows: () => true };
    const result = addSlide(
      "title-content",
      { title: "A", body: "b ".repeat(20).trim() },
      { measurer: wide },
    );
    expect(result.diagnostics.map((d) => d.code)).toContain("text/overflow");
  });
});

/** Capacities named in slot descriptions: "up to N items of M characters", "up to K characters". */
function capacity(description: string) {
  const items = /up to (\d+) items of (\d+) characters/.exec(description);
  const chars = /up to (\d+) characters/.exec(description.replace(items?.[0] ?? "", ""));
  return {
    items: items === null ? undefined : { count: Number(items[1]), length: Number(items[2]) },
    chars: chars === null ? undefined : Number(chars[1]),
  };
}

const ASSET = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";
const assets = { [ASSET]: { type: "image/png" as const, bytes: 100, width: 1200, height: 800 } };

/** Slot diagnostics of a slide whose required slots hold minimal content. */
function fill(layoutName: string, slot: string, value: unknown): string[] {
  const layout = defaultTemplate.layouts.find((l) => l.name === layoutName)!;
  const slots: Record<string, unknown> = {};
  for (const s of layout.slots) {
    if (s.required === true) slots[s.name] = s.kind === "image" ? { asset: ASSET, alt: "x" } : "T";
  }
  slots[slot] = value;
  const result = addSlide(layoutName, slots, { assets });
  return at(result.diagnostics, `/0/slots/${slot}`);
}

const FIT_CODES = ["text/shrunk", "text/overflow"];
const languages: Language[] = ["en", "ru"];

describe("03: declared capacity of the built-in text slots", () => {
  for (const layout of defaultTemplate.layouts) {
    for (const slot of layout.slots.filter((s): s is TextSlot => s.kind === "text")) {
      const { items, chars } = capacity(slot.description);
      it(`03: ${layout.name}/${slot.name} holds its declared capacity without text/shrunk or text/overflow`, () => {
        expect(chars).toBeDefined();
        for (const language of languages) {
          expect(fill(layout.name, slot.name, sampleText(chars!, language)), language).toEqual([]);
          if (items !== undefined) {
            const list = sampleItems(items.count, items.length, language);
            expect(fill(layout.name, slot.name, list), language).toEqual([]);
          }
        }
      });
    }
  }
});

describe("04: body capacity", () => {
  const body = defaultTemplate.layouts.find((l) => l.name === "title-content")!.slots[1]!;
  const { items, chars } = capacity(body.description);

  it("04: text twice as long as the body capacity gives text/shrunk or text/overflow", () => {
    for (const language of languages) {
      const long = [
        sampleText(chars! * 2, language),
        sampleItems(items!.count * 2, items!.length, language),
        sampleItems(items!.count, items!.length * 2, language),
      ];
      for (const value of long) {
        const found = fill("title-content", "body", value);
        expect(
          found.some((c) => FIT_CODES.includes(c)),
          language,
        ).toBe(true);
      }
    }
  });

  it("04: text within the body capacity gives neither", () => {
    for (const language of languages) {
      expect(fill("title-content", "body", sampleText(chars!, language))).toEqual([]);
      expect(
        fill("title-content", "body", sampleItems(items!.count, items!.length, language)),
      ).toEqual([]);
    }
  });
});
