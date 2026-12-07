import { describe, expect, it } from "vitest";
import { checkRenderedHtml } from "../../../test/support/html_safety.ts";
import { createRenderContext } from "../../render/context.ts";
import { renderSlide } from "../../render/index.ts";
import type { Deck } from "../../schema/deck.ts";
import reference from "./fixtures/chart.deck.json" with { type: "json" };
import { chartRenderer, formatValue, niceScale } from "./render.ts";
import type { ChartElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;
const context = (d = deck()) => createRenderContext(d, d.slides[0]!, {});
const render = (element: Record<string, unknown>) =>
  chartRenderer.render(element as unknown as ChartElement, context());
const wrap = (html: string) => `<div>${html}</div>`;

const base = {
  id: "e1",
  type: "chart",
  x: 10,
  y: 20,
  w: 400,
  h: 300,
  chart: "bar",
  categories: ["A", "B", "C"],
  series: [
    { name: "S1", values: [1, 2, 3] },
    { name: "S2", values: [4, null, 6] },
  ],
  textStyle: { font: "Arial", size: 12, color: "#595959" },
  colors: ["#AA0000", "#00BB00"],
};

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
}

/** `<rect>` elements filled with one of `colors`, in document order. */
function bars(html: string, colors: readonly string[]): Box[] {
  return [
    ...html.matchAll(
      /<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" fill="([^"]+)">/g,
    ),
  ]
    .map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      width: Number(m[3]),
      height: Number(m[4]),
      fill: m[5] ?? "",
    }))
    .filter((r) => colors.includes(r.fill) && r.width > 9 && r.height > 9);
}

/** Text content of every `<text>`, in document order. */
const texts = (html: string) => [...html.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);

describe("chart: render (features/chart.md, Рендер)", () => {
  it("chart render: ticks are 1, 2 or 5 × 10^k with 4 to 8 divisions", () => {
    expect(niceScale(0, 10)).toEqual({ min: 0, max: 10, step: 2 });
    expect(niceScale(0, 7)).toEqual({ min: 0, max: 8, step: 2 });
    expect(niceScale(0, 1_000_000)).toEqual({ min: 0, max: 1_000_000, step: 200_000 });
    expect(niceScale(0, 0.37)).toEqual({ min: 0, max: 0.4, step: 0.1 });
    for (const [lo, hi] of [
      [0, 1],
      [0, 3],
      [0, 171],
      [-3.25, 30],
      [-1000, -1],
      [-0.5, 0.5],
      [0, 0],
    ] as const) {
      const scale = niceScale(lo, hi);
      const divisions = Math.round((scale.max - scale.min) / scale.step);
      expect(divisions, `${lo}..${hi}`).toBeGreaterThanOrEqual(4);
      expect(divisions, `${lo}..${hi}`).toBeLessThanOrEqual(8);
      const mantissa = scale.step / 10 ** Math.floor(Math.log10(scale.step));
      expect([1, 2, 5]).toContain(Math.round(mantissa));
    }
  });

  it("chart render: axis from 0 when no value is negative, else from the tick at or below the minimum", () => {
    expect(niceScale(5, 30).min).toBe(0);
    expect(niceScale(-3.25, 30)).toEqual({ min: -10, max: 30, step: 10 });
    expect(niceScale(-12, 4).min).toBeLessThanOrEqual(-12);
  });

  it("chart render: label numbers have at most two decimals, without trailing zeros", () => {
    expect([formatValue(1 / 3), formatValue(2.5), formatValue(10), formatValue(-0.001)]).toEqual([
      "0.33",
      "2.5",
      "10",
      "0",
    ]);
    expect(formatValue(1.2)).toBe("1.2");
    expect(formatValue(-7.456)).toBe("-7.46");
  });

  it("chart render: clustered bars side by side, the gap is 1.5 bar widths, gaps draw nothing", () => {
    const html = render(base);
    const found = bars(html, ["#AA0000", "#00BB00"]);
    // Five values (one gap), in series order within each category.
    expect(found.map((b) => b.fill)).toEqual([
      "#AA0000",
      "#00BB00",
      "#AA0000",
      "#AA0000",
      "#00BB00",
    ]);
    const [a, b, c] = found as [Box, Box, Box];
    expect(b.x - a.x).toBeCloseTo(a.width, 4);
    // Category band = 2 bars + 1.5 bars of gap.
    expect(c.x - a.x).toBeCloseTo(3.5 * a.width, 4);
    // Taller value, taller bar; bars stand on one baseline.
    expect(b.height).toBeGreaterThan(a.height);
    expect(a.y + a.height).toBeCloseTo(b.y + b.height, 4);
  });

  it("chart render: stacked bars stand on each other", () => {
    const html = render({ ...base, grouping: "stacked" });
    const [lower, upper] = bars(html, ["#AA0000", "#00BB00"]) as [Box, Box];
    expect(lower.fill).toBe("#AA0000");
    expect(upper.x).toBeCloseTo(lower.x, 4);
    expect(upper.y + upper.height).toBeCloseTo(lower.y, 4);
  });

  it("chart render: horizontal bars grow along x; the first category is at the bottom", () => {
    const html = render({
      ...base,
      direction: "horizontal",
      series: [{ name: "S1", values: [1, 2, 3] }],
    });
    const found = bars(html, ["#AA0000"]);
    expect(found).toHaveLength(3);
    expect(found[0]!.height).toBeCloseTo(found[1]!.height, 4);
    expect(found[0]!.width).toBeLessThan(found[1]!.width);
    expect(found[0]!.y).toBeGreaterThan(found[1]!.y);
  });

  it("chart render: a line connects the points of a series; a gap breaks it", () => {
    const html = render({ ...base, chart: "line" });
    const paths = [...html.matchAll(/<path d="([^"]+)" fill="none" stroke="([^"]+)"/g)];
    expect(paths.map((m) => m[2])).toEqual(["#AA0000", "#00BB00"]);
    expect(paths[0]![1]!.match(/[ML]/g)).toEqual(["M", "L", "L"]);
    expect(paths[1]![1]!.match(/[ML]/g)).toEqual(["M", "M"]);
    expect(html).toContain('stroke-width="2.25"');
  });

  it("chart render: pie sectors go clockwise from the top in category order", () => {
    const html = render({
      ...base,
      chart: "pie",
      series: [{ name: "S", values: [1, 0, 3] }],
      colors: ["#AA0000", "#00BB00", "#0000CC"],
    });
    const sectors = [
      ...html.matchAll(/<path d="M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)A[^"]*" fill="([^"]+)"/g),
    ];
    // A zero value draws nothing; the first sector starts straight above the center.
    expect(sectors.map((m) => m[5])).toEqual(["#AA0000", "#0000CC"]);
    const [, cx, cy, x0, y0] = sectors[0]!.map(Number) as number[];
    expect(x0).toBeCloseTo(cx!, 4);
    expect(y0).toBeLessThan(cy!);
    // 1/4 of the circle: the first sector ends at the right of the center.
    expect(sectors[1]![3] !== undefined && Number(sectors[1]![3]) > cx!).toBe(true);
  });

  it("chart render: a single full sector is a circle", () => {
    const html = render({
      ...base,
      chart: "pie",
      categories: ["All"],
      series: [{ name: "S", values: [5] }],
      colors: ["#AA0000"],
    });
    expect(html).toMatch(/<ellipse [^>]*fill="#AA0000">/);
  });

  it("chart render: title at size × 1.4, legend entries in series order, value labels", () => {
    const html = render({ ...base, title: "Sales", legend: "bottom", dataLabels: true });
    expect(html).toMatch(/font-size="16.8" fill="#595959"[^>]*>Sales<\/text>/);
    const all = texts(html);
    expect(all.filter((t) => t === "S1" || t === "S2")).toEqual(["S1", "S2"]);
    for (const value of ["1", "2", "3", "4", "6"]) expect(all).toContain(value);
    // One label per value: five values, one gap.
    expect(all.length - texts(render({ ...base, title: "Sales", legend: "bottom" })).length).toBe(
      5,
    );
  });

  it("chart render: a pie legend lists the categories", () => {
    const html = render({
      ...base,
      chart: "pie",
      legend: "right",
      series: [{ name: "S", values: [1, 2, 3] }],
      colors: ["#AA0000", "#00BB00", "#0000CC"],
    });
    expect(texts(html).filter((t) => ["A", "B", "C"].includes(t!))).toEqual(["A", "B", "C"]);
  });

  it("chart render: axis titles are drawn", () => {
    const all = texts(render({ ...base, categoryAxisTitle: "Quarter", valueAxisTitle: "USD" }));
    expect(all).toContain("Quarter");
    expect(all).toContain("USD");
  });

  it("chart render: every reference chart renders whitelisted markup", () => {
    const d = deck();
    for (const slide of d.slides) {
      const html = renderSlide(d, slide.id);
      expect(checkRenderedHtml(html).problems, slide.id).toEqual([]);
    }
  });

  it("chart render: hostile strings are escaped", () => {
    const html = render({
      ...base,
      title: '<script>alert(1)</script>" onload="x',
      categories: ["</style>", "url(x)", "javascript:x"],
      legend: "top",
    });
    expect(html).not.toContain("<script>");
    expect(checkRenderedHtml(wrap(html)).problems).toEqual([]);
  });

  it("chart render: broken values do not throw and are replaced", () => {
    for (const broken of [
      { ...base, chart: "area", categories: "x", series: [{ values: "y" }], colors: null },
      { ...base, textStyle: 5, w: "400", legend: "middle", direction: 7 },
      { ...base, series: [{ name: 1, values: [Infinity, Number.NaN, "3", 1e308, 1e308] }] },
      { ...base, chart: "pie", series: [{ name: "S", values: [-1, 0, null] }] },
      { ...base, chart: "line", categories: [], series: [] },
    ]) {
      const html = render(broken);
      expect(checkRenderedHtml(wrap(html)).problems).toEqual([]);
    }
  });

  it("chart render: horizontal clustered bars put the first series nearest the origin (bottom)", () => {
    const html = render({ ...base, direction: "horizontal" });
    const [first, second] = bars(html, ["#AA0000", "#00BB00"]) as [Box, Box];
    expect(first.fill).toBe("#AA0000");
    expect(first.y).toBeGreaterThan(second.y);
  });

  it("chart render: gapWidth and overlap set the bar width and spacing", () => {
    const narrow = bars(render(base), ["#AA0000", "#00BB00"]);
    const wide = bars(render({ ...base, gapWidth: 50 }), ["#AA0000", "#00BB00"]);
    // Band = 2 bars + gap: 3.5 widths at 150, 2.5 widths at 50.
    expect(wide[0]!.width / narrow[0]!.width).toBeCloseTo(3.5 / 2.5, 3);
    const overlapped = bars(render({ ...base, overlap: 50 }), ["#AA0000", "#00BB00"]);
    expect(overlapped[1]!.x - overlapped[0]!.x).toBeCloseTo(overlapped[0]!.width / 2, 3);
  });

  it("chart render: a hidden value axis has no tick labels; gridlines only when set", () => {
    const shown = render(base);
    expect(shown.match(/stroke="#D9D9D9"/g)?.length).toBeGreaterThan(0);
    expect(texts(shown)).toContain("6");
    const hidden = render({ ...base, valueAxis: false, gridlines: false });
    expect(hidden).not.toContain('stroke="#D9D9D9"');
    expect(texts(hidden)).toEqual(["A", "B", "C"]);
    // The category axis line stays.
    expect(hidden.match(/<line [^>]*stroke="#BFBFBF"/g)).toHaveLength(1);
  });

  it("chart render: percent formats: labels and ticks read 42%, not 0.42", () => {
    const share = {
      ...base,
      categories: ["SOV", "SOS"],
      series: [
        { name: "Sber", values: [0.58, 0.37] },
        { name: "Sovcom", values: [0.42, 0.63] },
      ],
      dataLabels: true,
      valueFormat: "0%",
    };
    const all = texts(render(share));
    expect(all).toEqual(expect.arrayContaining(["58%", "42%", "37%", "63%"]));
    expect(all).not.toContain("0.42");
    expect(texts(render({ ...share, valueFormat: "0.0%" }))).toContain("58.0%");
    // Ticks of a percent axis: 0%, 20%, …, 80%.
    expect(texts(render(share))).toEqual(expect.arrayContaining(["0%", "20%", "80%"]));
  });

  it("chart render: 100% stacks fill the plot height; the axis is 0% to 100%", () => {
    const html = render({
      ...base,
      categories: ["SOV"],
      series: [
        { name: "Sber", values: [58] },
        { name: "Sovcom", values: [42] },
      ],
      grouping: "percentStacked",
    });
    const [lower, upper] = bars(html, ["#AA0000", "#00BB00"]) as [Box, Box];
    expect(lower.height / upper.height).toBeCloseTo(58 / 42, 3);
    expect(texts(html)).toEqual(expect.arrayContaining(["0%", "100%"]));
  });

  it("chart render: stacked columns with a side legend list the top of the stack first", () => {
    const names = (html: string) => texts(html).filter((t) => t === "S1" || t === "S2");
    expect(names(render({ ...base, grouping: "stacked", legend: "right" }))).toEqual(["S2", "S1"]);
    expect(names(render({ ...base, grouping: "percentStacked", legend: "left" }))).toEqual([
      "S2",
      "S1",
    ]);
    expect(names(render({ ...base, grouping: "stacked", legend: "bottom" }))).toEqual(["S1", "S2"]);
    expect(names(render({ ...base, legend: "right" }))).toEqual(["S1", "S2"]);
    expect(
      names(render({ ...base, direction: "horizontal", grouping: "stacked", legend: "right" })),
    ).toEqual(["S1", "S2"]);
  });

  it("chart render: a side legend is as wide as its longest entry and never clipped", () => {
    const long = "СовкомБанк (20)";
    const html = render({
      ...base,
      w: 280,
      series: [
        { name: "Сбер (18*)", values: [1, 2, 3] },
        { name: long, values: [1, 2, 3] },
      ],
      legend: "right",
    });
    expect(texts(html)).toContain(long);
    const entry = new RegExp(
      `<text x="([\\d.]+)" [^>]*>${long.replace(/[()*]/g, "\\$&")}</text>`,
    ).exec(html);
    const x = Number(entry?.[1]);
    const width = createRenderContext(deck(), deck().slides[0]!, {}).textWidth(long, 12);
    expect(x + width).toBeLessThanOrEqual(280 - 8 + 0.01);
    // Too long for half the element: cut with an ellipsis.
    const cut = texts(
      render({
        ...base,
        w: 120,
        legend: "right",
        series: [{ name: "x".repeat(80), values: [1, 2, 3] }],
        colors: ["#AA0000"],
      }),
    );
    expect(cut.some((t) => t!.endsWith("…") && t!.length < 80)).toBe(true);
  });

  it("chart render: combination: lines over bars, secondary ticks on the right, invisible lines only labelled", () => {
    const html = render({
      ...base,
      series: [
        { name: "Plan", values: [100, 120, 140] },
        {
          name: "Delta",
          values: [0.5, 1.17, 0.9],
          kind: "line",
          axis: "secondary",
          showLine: false,
          dataLabels: true,
        },
        { name: "Trend", values: [110, 115, 130], kind: "line" },
      ],
      colors: ["#AA0000", "#00BB00", "#0000CC"],
      secondaryValueFormat: "0%",
    });
    expect(bars(html, ["#AA0000"])).toHaveLength(3);
    const paths = [...html.matchAll(/<path d="[^"]+" fill="none" stroke="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(paths).toEqual(["#0000CC"]);
    expect(html.lastIndexOf("<rect")).toBeLessThan(html.indexOf('fill="none" stroke="#0000CC"'));
    const all = texts(html);
    expect(all).toEqual(expect.arrayContaining(["50%", "117%", "90%"]));
    // Secondary ticks start at the right edge of the plot, anchored at their start.
    expect(html).toMatch(/text-anchor="start"[^>]*>120%<\/text>/);
  });

  it("chart render: hostile sizes are cut to the schema limits", () => {
    const n = 20_000;
    const started = performance.now();
    const html = render({
      ...base,
      grouping: "stacked",
      categories: Array.from({ length: n }, (_, i) => `c${i}`),
      series: Array.from({ length: 300 }, () => ({
        name: "s",
        values: Array.from({ length: n }, () => 1),
      })),
      colors: [],
    });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(html.match(/<rect /g)?.length).toBe(200 * 50);
  });

  it("chart render: cutting long legend labels is fast (binary search)", () => {
    const n = 200;
    const started = performance.now();
    const html = render({
      ...base,
      chart: "pie",
      legend: "right",
      categories: Array.from({ length: n }, (_, i) => `${i} ${"x".repeat(495)}`),
      series: [{ name: "S", values: Array.from({ length: n }, () => 1) }],
      colors: Array.from({ length: n }, () => "#AA0000"),
    });
    expect(performance.now() - started).toBeLessThan(400);
    expect(texts(html).filter((t) => t!.endsWith("…"))).toHaveLength(n);
  });

  it("chart render: numeric formats: fixed decimals and thousands grouped by commas", () => {
    expect(formatValue(108.08, "0")).toBe("108");
    expect(formatValue(119.4, "0.0")).toBe("119.4");
    expect(formatValue(1234567.891, "#,##0.00")).toBe("1,234,567.89");
    expect(formatValue(-1234.5, "#,##0")).toBe("-1,235");
    expect(formatValue(-0.04, "0.0")).toBe("0.0");
    const all = texts(
      render({
        ...base,
        dataLabels: true,
        valueFormat: "0",
        series: [{ name: "S1", values: [108.08, 119.4, 77.2] }],
        colors: ["#AA0000"],
      }),
    );
    expect(all).toEqual(expect.arrayContaining(["108", "119", "77"]));
  });

  it("chart render: a manual scale sets the ticks; values beyond it stop at the edge", () => {
    const html = render({
      ...base,
      valueScale: { max: 220, majorUnit: 55 },
      series: [{ name: "S1", values: [100, 300, 50] }],
      colors: ["#AA0000"],
    });
    expect(texts(html)).toEqual(expect.arrayContaining(["0", "55", "110", "165", "220"]));
    expect(texts(html)).not.toContain("200");
    const [, tall] = bars(html, ["#AA0000"]) as [Box, Box];
    const grid = [...html.matchAll(/<line x1="[^"]+" y1="([^"]+)" [^>]*stroke="#D9D9D9"/g)].map(
      (m) => Number(m[1]),
    );
    expect(tall.y).toBeCloseTo(
      grid.reduce((a, b) => Math.min(a, b), Infinity),
      3,
    );
  });

  it("chart render: hostile scales cannot blow up the tick count", () => {
    const started = performance.now();
    const html = render({ ...base, valueScale: { min: 0, max: 1e12, majorUnit: 1e-6 } });
    expect(performance.now() - started).toBeLessThan(1000);
    expect(html.match(/stroke="#D9D9D9"/g)!.length).toBeLessThanOrEqual(1001);
    expect(
      checkRenderedHtml(wrap(render({ ...base, valueScale: { min: 5, max: 1, majorUnit: -1 } })))
        .problems,
    ).toEqual([]);
  });

  it("chart render: categoryAxis false draws no category labels", () => {
    const all = texts(render({ ...base, categoryAxis: false }));
    expect(all).not.toContain("A");
    expect(all).not.toContain("B");
  });

  it("chart render: label positions for bars and lines", () => {
    const one = {
      ...base,
      dataLabels: true,
      series: [{ name: "S1", values: [1.3, 2.7, 3.1] }],
      colors: ["#AA0000"],
    };
    const y = (html: string, text: string) =>
      Number(new RegExp(`<text x="[^"]+" y="([^"]+)"[^>]*>${text}</text>`).exec(html)?.[1]);
    const out = render(one);
    const inside = render({
      ...one,
      series: [{ name: "S1", values: [1.3, 2.7, 3.1], labelPosition: "inEnd" }],
    });
    const [bar0] = bars(out, ["#AA0000"]) as [Box];
    expect(y(out, "1.3")).toBeLessThan(bar0.y);
    expect(y(inside, "1.3")).toBeGreaterThan(bar0.y);
    const line = { ...one, chart: "line" };
    expect(render(line)).toMatch(/text-anchor="start"[^>]*>2.7<\/text>/);
    expect(
      render({ ...line, series: [{ name: "S1", values: [1.3, 2.7, 3.1], labelPosition: "l" }] }),
    ).toMatch(/text-anchor="end"[^>]*>2.7<\/text>/);
  });

  it("chart render: a min above the data gives an empty plot, as PowerPoint (N3)", () => {
    const html = render({
      ...base,
      valueScale: { min: 100 },
      series: [{ name: "S1", values: [1, 2, 3] }],
      colors: ["#AA0000"],
    });
    expect(texts(html)).toEqual(expect.arrayContaining(["100"]));
    expect(texts(html)).not.toContain("0");
    const heights = [...html.matchAll(/<rect [^>]*height="([^"]+)" fill="#AA0000"/g)].map((m) =>
      Number(m[1]),
    );
    expect(heights.every((h) => h === 0)).toBe(true);
  });
});
