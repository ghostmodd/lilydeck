import { describe, expect, it } from "vitest";
import { createRenderContext } from "../../render/context.ts";
import type { Deck } from "../../schema/deck.ts";
import { checkRenderedHtml } from "../../../test/support/html_safety.ts";
import reference from "./fixtures/shape.deck.json" with { type: "json" };
import { SHAPE_GEOMETRY, shapeRenderer } from "./render.ts";
import type { Geometry, ShapeElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;
const context = (d = deck()) => createRenderContext(d, d.slides[0]!, {});
const render = (element: Record<string, unknown>) =>
  shapeRenderer.render(element as unknown as ShapeElement, context());
const wrap = (html: string) => `<div>${html}</div>`;

const base = { id: "e1", type: "shape", geometry: "rect", x: 10, y: 20, w: 200, h: 100 };
const run = { text: "Hi", font: "Arial", size: 12, color: "#1F2933" };

/** features/shape.md, "Геометрия": outline and text area per geometry, for w × h. */
const EXPECTED: { readonly [G in Geometry]: { d: string; area: string } } = {
  rect: { d: "M0 0H200V100H0Z", area: "left:0pt;top:0pt;width:200pt;height:100pt" },
};

describe("shape: render", () => {
  it("shape criterion: each geometry renders the outline of the table", () => {
    for (const geometry of Object.keys(SHAPE_GEOMETRY) as Geometry[]) {
      const html = render({ ...base, geometry, text: { paragraphs: [{ runs: [run] }] } });
      expect(html).toContain(`<path d="${EXPECTED[geometry].d}"`);
      expect(html).toContain(`style="position:absolute;${EXPECTED[geometry].area};`);
    }
  });

  it("shape render: SVG viewBox in points, fill and stroke opacity as attributes", () => {
    const html = render({
      ...base,
      fill: { color: "#3E7CB1", opacity: 0.4 },
      stroke: { color: "#1F2933", width: 2.5, opacity: 0.6 },
    });
    expect(html).toContain('<svg viewBox="0 0 200 100" preserveAspectRatio="none"');
    expect(html).toContain(
      'fill="#3E7CB1" fill-opacity="0.4" stroke="#1F2933" stroke-width="2.5" stroke-opacity="0.6"',
    );
  });

  it("shape render: no fill and no stroke are explicit", () => {
    expect(render(base)).toContain('fill="none" stroke="none"');
  });

  it("shape render: text block is a flex column with valign and inset padding", () => {
    const html = render({
      ...base,
      text: {
        valign: "middle",
        inset: { l: 1, t: 2, r: 3, b: 4 },
        paragraphs: [{ runs: [run] }],
      },
    });
    expect(html).toContain(
      "box-sizing:border-box;padding:2pt 3pt 4pt 1pt;display:flex;flex-direction:column;justify-content:center",
    );
    const bottom = render({ ...base, text: { valign: "bottom", paragraphs: [{ runs: [run] }] } });
    expect(bottom).toContain("padding:3.6pt 7.2pt 3.6pt 7.2pt");
    expect(bottom).toContain("justify-content:flex-end");
  });

  it("shape render: paragraph line-height is lineSpacing × 1.2, wrap false gives pre", () => {
    const html = render({
      ...base,
      text: { wrap: false, paragraphs: [{ lineSpacing: 1.15, align: "right", runs: [run] }] },
    });
    expect(html).toContain("margin:0;");
    expect(html).toContain("text-align:right;line-height:1.38;");
    expect(html).toContain("white-space:pre;");
    expect(render({ ...base, text: { paragraphs: [{ runs: [run] }] } })).toContain(
      "white-space:pre-wrap;",
    );
  });

  it("shape render: run styles and the font stack", () => {
    const html = render({
      ...base,
      text: {
        paragraphs: [
          {
            runs: [
              {
                ...run,
                font: "Times New Roman",
                bold: true,
                italic: true,
                underline: true,
                strike: true,
              },
            ],
          },
        ],
      },
    });
    expect(html).toContain(
      "font-family:&#39;Times New Roman&#39;, &#39;Liberation Sans&#39;, Arial, sans-serif;font-size:12pt;color:#1F2933;font-weight:bold;font-style:italic;text-decoration:underline line-through",
    );
  });

  it("shape render: bullets and numbers are text in a LIST_INDENT block, no <ul>/<ol>", () => {
    const html = render({
      ...base,
      text: {
        paragraphs: [
          { list: "number", runs: [run] },
          { list: "bullet", level: 1, runs: [run] },
          { list: "number", runs: [run] },
          { runs: [run] },
          { list: "number", level: 2, runs: [run] },
        ],
      },
    });
    const markers = [...html.matchAll(/margin-left:-24pt[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(markers).toEqual(["1.", "•", "2.", "1."]);
    expect(html).toContain("padding-left:24pt;");
    expect(html).toContain("padding-left:48pt;");
    expect(html).toContain("padding-left:72pt;");
    expect(html).toContain("display:inline-block;width:24pt;margin-left:-24pt");
    expect(html).not.toMatch(/<ul|<ol|<li/);
  });

  it("shape render: line breaks stay in text; an empty paragraph keeps its line", () => {
    const html = render({
      ...base,
      text: {
        paragraphs: [{ runs: [{ ...run, text: "a\nb\tc" }] }, { runs: [{ ...run, text: "" }] }],
      },
    });
    expect(html).toContain(">a\nb\tc</span></p>");
    expect(html).toContain("></span><br></p>");
  });

  it("shape render: text is not mirrored on flipped shapes", () => {
    const html = render({
      ...base,
      rotation: 45,
      flipH: true,
      flipV: true,
      text: { paragraphs: [{ runs: [run] }] },
    });
    expect(html).toContain("transform:rotate(45deg) scale(-1, -1)");
    expect(html).toContain("justify-content:flex-start;transform:scale(-1, -1)");
    expect(render({ ...base, text: { paragraphs: [{ runs: [run] }] } })).not.toContain("transform");
  });

  it("shape render: reference deck output is safe", () => {
    const d = deck();
    for (const element of d.slides[0]!.elements) {
      const html = shapeRenderer.render(element as ShapeElement, context(d));
      expect(checkRenderedHtml(wrap(html)).problems).toEqual([]);
    }
  });

  it("shape render: broken values do not throw and are replaced", () => {
    const html = render({
      ...base,
      geometry: "star",
      w: "200",
      fill: null,
      stroke: { color: 5, width: {}, opacity: "x" },
      text: { paragraphs: [null, { runs: "x" }, { runs: [null, { text: 5, size: Infinity }] }] },
    });
    expect(html).toContain('d="M0 0H0V100H0Z"');
    expect(html).toContain('stroke="#000000" stroke-width="0" stroke-opacity="0"');
    expect(checkRenderedHtml(wrap(html)).problems).toEqual([]);
  });
});
