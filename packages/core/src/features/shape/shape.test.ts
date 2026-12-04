import { describe, expect, it } from "vitest";
import { normalize } from "../../normalize.ts";
import type { Deck } from "../../schema/deck.ts";
import { validate } from "../../validate.ts";
import reference from "./fixtures/shape.deck.json" with { type: "json" };
import { shapeOutliner, textBodyToValue } from "./outline.ts";
import type { ShapeElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;
const shape = (d: Deck, i: number) =>
  d.slides[0]!.elements[i] as ShapeElement & Record<string, unknown>;
const codes = (d: Deck) => validate(d).diagnostics.map((x) => `${x.code} ${x.path ?? ""}`);

const run = (text: string, extra: Record<string, unknown> = {}) => ({
  text,
  font: "Arial",
  size: 12,
  color: "#000000",
  ...extra,
});

describe("shape: schema", () => {
  it("shape: reference deck is valid and in normal form", () => {
    expect(validate(deck()).diagnostics).toEqual([]);
    expect(normalize(deck())).toEqual(deck());
  });

  it("shape: rect needs w > 0 and h > 0", () => {
    const d = deck();
    Object.assign(shape(d, 2), { w: 0, h: 0 });
    expect(codes(d)).toEqual([
      "schema/geometry-constraint /slides/0/elements/2/w",
      "schema/geometry-constraint /slides/0/elements/2/h",
    ]);
  });

  it("shape: role requires text", () => {
    const d = deck();
    shape(d, 2).role = "body";
    expect(codes(d)).toEqual(["schema/role-constraint /slides/0/elements/2/role"]);
  });

  it("shape: at most one title per slide", () => {
    const d = deck();
    shape(d, 1).role = "title";
    expect(codes(d)).toEqual(["schema/role-constraint /slides/0/elements/1/role"]);
  });

  it("shape: titles on different slides are fine", () => {
    const d = deck();
    d.slides[1]!.elements.push({ ...shape(d, 0), id: "e9" });
    expect(codes(d)).toEqual([]);
  });
});

describe("shape: outline", () => {
  it("shape: outline keeps id, geometry, role and text, drops position and style", () => {
    expect(shapeOutliner.outline(shape(deck(), 0))).toEqual({
      id: "e1",
      type: "shape",
      geometry: "rect",
      role: "title",
      text: "**Shapes and text**",
    });
    expect(shapeOutliner.outline(shape(deck(), 2))).toEqual({
      id: "e3",
      type: "shape",
      geometry: "rect",
    });
  });

  it("shape: plain paragraphs become a string with \\n between them", () => {
    expect(
      textBodyToValue({ paragraphs: [{ runs: [run("a")] }, { runs: [run("b", { bold: true })] }] }),
    ).toBe("a\n**b**");
  });

  it("shape: lists nest by level and plain paragraphs become items", () => {
    const value = textBodyToValue({
      paragraphs: [
        { list: "bullet", runs: [run("one")] },
        { list: "bullet", level: 1, runs: [run("one.a")] },
        { list: "number", level: 3, runs: [run("deep")] },
        { runs: [run("plain")] },
      ],
    });
    expect(value).toEqual([
      { text: "one", children: [{ text: "one.a", children: ["deep"] }] },
      "plain",
    ]);
  });

  it("shape: inline Markdown keeps bold, italic and URL links and escapes special characters", () => {
    const value = textBodyToValue({
      paragraphs: [
        {
          runs: [
            run("2*3 [x] (y) \\ "),
            run("bold", { bold: true }),
            run(" "),
            run("both", { bold: true, italic: true }),
            run(" "),
            run("site", { link: { url: "https://e.com/a_(b)" }, underline: true }),
            run(" "),
            run("slide", { link: { slide: "s2" } }),
          ],
        },
      ],
    });
    expect(value).toBe(
      "2\\*3 \\[x\\] \\(y\\) \\\\ **bold** ***both*** [site](https://e.com/a_\\(b\\)) slide",
    );
  });
});
