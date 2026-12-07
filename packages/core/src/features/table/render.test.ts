import { describe, expect, it } from "vitest";
import { checkRenderedHtml } from "../../../test/support/html_safety.ts";
import { createRenderContext } from "../../render/context.ts";
import { renderSlide } from "../../render/index.ts";
import type { Deck } from "../../schema/deck.ts";
import reference from "./fixtures/table.deck.json" with { type: "json" };
import { tableRenderer } from "./render.ts";
import type { TableElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;
const context = (d = deck()) => createRenderContext(d, d.slides[0]!, {});
const render = (element: Record<string, unknown>) =>
  tableRenderer.render(element as unknown as TableElement, context());
const wrap = (html: string) => `<div>${html}</div>`;
const run = { text: "Hi", font: "Arial", size: 12, color: "#1F2933" };
const base = { id: "e9", type: "table", x: 10, y: 20, w: 200, h: 60 };

describe("table: render (features/table.md, Рендер)", () => {
  it("table render: fixed layout, collapsed borders, column widths on <col>", () => {
    const html = render({
      ...base,
      columns: [120, 80],
      rows: [{ height: 60, cells: [{}, {}] }],
    });
    expect(html).toContain(
      '<table style="table-layout:fixed;border-collapse:collapse;width:200pt"><colgroup><col style="width:120pt"><col style="width:80pt"></colgroup><tbody>',
    );
    expect(html).toContain('<tr style="height:60pt">');
    expect(html).toMatch(
      /^<div data-lilideck-element="e9" style="position:absolute;left:10pt;top:20pt;width:200pt;height:60pt">/,
    );
  });

  it("table render: merges are colspan and rowspan, null positions give no cell", () => {
    const html = tableRenderer.render(deck().slides[0]!.elements[0] as TableElement, context());
    const report = checkRenderedHtml(wrap(html));
    expect(report.problems).toEqual([]);
    expect(report.tags.get("td")).toBe(12);
    expect(report.tags.get("tr")).toBe(4);
    expect(report.tags.get("col")).toBe(4);
    expect(html).toContain('<td colspan="2" style=');
    expect(html).toContain('<td rowspan="2" style=');
    expect(html).toContain('<td colspan="3" style=');
  });

  it("table render: fill, per-side borders, vertical alignment; absent borders are none", () => {
    const html = render({
      ...base,
      columns: [200],
      rows: [
        {
          height: 60,
          cells: [
            {
              fill: { color: "#3E7CB1", opacity: 0.25 },
              border: {
                l: { color: "#FF0000", width: 1.5 },
                b: { color: "#00FF00", width: 2, opacity: 0.5 },
              },
              text: { valign: "bottom", paragraphs: [{ runs: [run] }] },
            },
          ],
        },
      ],
    });
    expect(html).toContain(
      '<td style="padding:0;vertical-align:bottom;background-color:rgba(62, 124, 177, 0.25);border-left:1.5pt solid #FF0000;border-top:none;border-right:none;border-bottom:2pt solid rgba(0, 255, 0, 0.5)">',
    );
  });

  it("table render: cell text is the text block of a shape, in the flow of the cell", () => {
    const html = render({
      ...base,
      columns: [200],
      rows: [
        {
          height: 60,
          cells: [{ text: { inset: { l: 1, t: 2, r: 3, b: 4 }, paragraphs: [{ runs: [run] }] } }],
        },
      ],
    });
    expect(html).toContain(
      '<td style="padding:0;vertical-align:top;border-left:none;border-top:none;border-right:none;border-bottom:none"><div style="position:relative;left:0pt;top:0pt;width:100%;height:auto;box-sizing:border-box;padding:2pt 3pt 4pt 1pt;display:flex;flex-direction:column;justify-content:flex-start"><p ',
    );
    expect(html).toContain("font-family:&#39;Arial&#39;");
    expect(html).toContain(">Hi</span>");
  });

  it("table render: the reference deck renders through renderSlide safely", () => {
    const d = deck();
    for (const slide of d.slides) {
      expect(checkRenderedHtml(renderSlide(d, slide.id)).problems).toEqual([]);
    }
  });

  it("table render: broken values do not throw and are replaced", () => {
    const html = render({
      ...base,
      w: "200",
      columns: [null, "x", 5],
      rows: [
        null,
        { height: {}, cells: "x" },
        {
          height: 10,
          cells: [
            null,
            5,
            { colSpan: 1.5, rowSpan: 1e9, fill: null, border: { l: { width: "1", color: 7 } } },
            { text: { valign: "__proto__", paragraphs: "x" }, border: [] },
          ],
        },
      ],
    });
    expect(html).toContain("width:0pt");
    expect(html).toContain(
      '<td rowspan="1000" style="padding:0;vertical-align:top;border-left:0pt solid #000000;',
    );
    expect(checkRenderedHtml(wrap(html)).problems).toEqual([]);
    expect(() => render({ ...base, columns: {}, rows: 5 })).not.toThrow();
  });

  it("table render: an untrusted deck is cut to 50 columns and 200 rows", () => {
    const html = render({
      ...base,
      columns: Array<number>(60).fill(1),
      rows: Array.from({ length: 250 }, () => ({
        height: 1,
        cells: Array.from({ length: 60 }, () => ({})),
      })),
    });
    const report = checkRenderedHtml(wrap(html));
    expect(report.tags.get("col")).toBe(50);
    expect(report.tags.get("tr")).toBe(200);
    expect(report.tags.get("td")).toBe(50 * 200);
  });
});
