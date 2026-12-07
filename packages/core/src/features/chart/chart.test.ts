import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createMemoryAssetStore } from "../../assets/memory_store.ts";
import { exportPptx } from "../../export/index.ts";
import { importPptx } from "../../import/index.ts";
import { normalize } from "../../normalize.ts";
import { outline } from "../../outline.ts";
import type { Deck } from "../../schema/deck.ts";
import { validate } from "../../validate.ts";
import reference from "./fixtures/chart.deck.json" with { type: "json" };
import { chartOutliner } from "./outline.ts";
import { NUMBER_FORMATS, labelPositions, type ChartElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;
const chart = (d: Deck, slide: number, i = 0) =>
  d.slides[slide]!.elements[i] as ChartElement & Record<string, unknown>;
const codes = (d: Deck) => validate(d).diagnostics.map((x) => `${x.code} ${x.path ?? ""}`);
/** Slide 0 holds a bar chart, slide 2 a line chart, slide 3 a pie chart. */
const BAR = "/slides/0/elements/0";
const PIE = "/slides/3/elements/0";

const color = fc.constantFrom("#2563EB", "#F59E0B", "#10B981", "#EF4444", "#000000");
const text = fc
  .string({ maxLength: 12 })
  .map((v) => v.replace(/[^\u0020-\u007E\u0400-\u04FF]/g, "?"));
const value = fc.oneof(
  fc.constant(null),
  fc.integer({ min: -1000, max: 1000 }),
  fc.double({ min: -1e6, max: 1e6, noNaN: true }).map((v) => (Object.is(v, -0) ? 0 : v)),
);
const format = fc.constantFrom(undefined, ...NUMBER_FORMATS);
/** Scales of every shape: min-only, max-only (also ≤ 0), both, with or without a step. */
const scale = fc.option(
  fc
    .record({
      min: fc.option(fc.integer({ min: -100, max: 50 }), { nil: undefined }),
      max: fc.option(fc.integer({ min: -100, max: 600 }), { nil: undefined }),
      unit: fc.option(fc.integer({ min: 1, max: 100 }), { nil: undefined }),
    })
    .map(({ min, max, unit }) => {
      const out: Record<string, number> = {};
      if (min !== undefined) out.min = min;
      if (max !== undefined) out.max = max;
      if (unit !== undefined) out.majorUnit = unit;
      return out;
    }),
  { nil: undefined },
);

/** A random valid chart of any kind, with the combination, axis and format fields. */
const arbChart = fc
  .record({
    chart: fc.constantFrom("bar", "line", "pie"),
    categories: fc.array(text, { minLength: 1, maxLength: 5 }),
    seriesCount: fc.integer({ min: 1, max: 4 }),
    seed: fc.array(
      fc.record({
        name: text,
        line: fc.boolean(),
        secondary: fc.boolean(),
        hidden: fc.boolean(),
        labels: fc.option(fc.boolean(), { nil: undefined }),
      }),
      { minLength: 4, maxLength: 4 },
    ),
    values: fc.array(value, { minLength: 20, maxLength: 20 }),
    title: fc.option(text, { nil: undefined }),
    legend: fc.constantFrom(undefined, "top", "bottom", "left", "right"),
    dataLabels: fc.boolean(),
    direction: fc.constantFrom("vertical", "horizontal"),
    grouping: fc.constantFrom("clustered", "stacked", "percentStacked"),
    gapWidth: fc.integer({ min: 0, max: 500 }),
    overlap: fc.integer({ min: -100, max: 100 }),
    valueAxis: fc.boolean(),
    gridlines: fc.boolean(),
    secondaryValueAxis: fc.boolean(),
    valueFormat: format,
    secondaryValueFormat: format,
    axisTitle: fc.option(text, { nil: undefined }),
    categoryAxis: fc.boolean(),
    valueScale: scale,
    secondaryScale: scale,
    positions: fc.array(fc.nat({ max: 8 }), { minLength: 4, maxLength: 4 }),
  })
  .map((r) => {
    const n = r.categories.length;
    const kind = r.chart as "bar" | "line" | "pie";
    const count = kind === "pie" ? 1 : r.seriesCount;
    const series = r.seed.slice(0, count).map((s, i) => {
      const values = r.categories.map((_, j) => r.values[(i * 5 + j) % 20] ?? null);
      const out: Record<string, unknown> = {
        name: s.name,
        values:
          kind === "pie" ? values.map((v, j) => Math.abs(v ?? 0) + (j === 0 ? 1 : 0)) : values,
      };
      const line =
        kind === "line" || (kind === "bar" && i > 0 && s.line && r.direction === "vertical");
      if (kind === "bar" && line) out.kind = "line";
      if (line && i > 0 && s.secondary) out.axis = "secondary";
      if (line && s.hidden) out.showLine = false;
      if (kind !== "pie" && s.labels !== undefined) out.dataLabels = s.labels;
      return out;
    });
    const secondary = series.some((s) => s.axis === "secondary");
    const element: Record<string, unknown> = {
      id: "e1",
      type: "chart",
      x: 10,
      y: 20,
      w: 400,
      h: 300,
      chart: kind,
      categories: r.categories,
      series,
      textStyle: { font: "Arial", size: 12, color: "#595959" },
      colors: Array.from(
        { length: kind === "pie" ? n : series.length },
        (_, i) => ["#2563EB", "#F59E0B", "#10B981", "#EF4444", "#000000"][i % 5],
      ),
    };
    if (r.title !== undefined) element.title = r.title;
    if (r.legend !== undefined) element.legend = r.legend;
    if (r.dataLabels) element.dataLabels = true;
    if (r.valueFormat !== undefined) element.valueFormat = r.valueFormat;
    if (kind !== "pie") {
      Object.assign(element, { valueAxis: r.valueAxis, gridlines: r.gridlines });
      if (r.axisTitle !== undefined) element.valueAxisTitle = r.axisTitle;
      if (secondary) {
        element.secondaryValueAxis = r.secondaryValueAxis;
        if (r.secondaryValueFormat !== undefined)
          element.secondaryValueFormat = r.secondaryValueFormat;
        if (r.axisTitle !== undefined) element.secondaryAxisTitle = r.axisTitle;
      }
    }
    if (kind !== "pie") {
      element.categoryAxis = r.categoryAxis;
      if (r.valueScale !== undefined) element.valueScale = r.valueScale;
      if (secondary && r.secondaryScale !== undefined) element.secondaryScale = r.secondaryScale;
    }
    const grouping = kind === "bar" ? r.grouping : undefined;
    series.forEach((s, i) => {
      const allowed = labelPositions(kind, grouping, s);
      s.labelPosition = allowed[(r.positions[i] ?? 0) % allowed.length];
    });
    if (kind === "bar") {
      const lines = series.some((s) => s.kind === "line");
      Object.assign(element, {
        direction: lines ? "vertical" : r.direction,
        grouping: r.grouping,
        gapWidth: r.gapWidth,
      });
      if (r.grouping === "clustered") element.overlap = r.overlap;
    }
    void color;
    return element;
  });

describe("chart: schema (features/chart.md, Правила валидации)", () => {
  it("chart: reference deck is valid and in normal form", () => {
    expect(validate(deck()).diagnostics).toEqual([]);
    expect(normalize(deck())).toEqual(deck());
  });

  it("chart: defaults are dropped by normalize", () => {
    const d = deck();
    Object.assign(chart(d, 0), { dataLabels: false, direction: "vertical", grouping: "clustered" });
    expect(validate(d).ok).toBe(true);
    const normalized = chart(normalize(d), 0);
    expect(
      "dataLabels" in normalized || "direction" in normalized || "grouping" in normalized,
    ).toBe(false);
  });

  it("chart: 1 to 200 categories", () => {
    const d = deck();
    Object.assign(chart(d, 0), { categories: [], series: [], colors: [] });
    expect(codes(d)).toContain(`schema/chart-data ${BAR}/categories`);
    const many = Array.from({ length: 201 }, (_, i) => `c${i}`);
    const big = deck();
    Object.assign(chart(big, 0), {
      categories: many,
      series: [{ name: "s", values: many.map(() => 1) }],
      colors: ["#000000"],
    });
    expect(codes(big)).toEqual([`schema/chart-data ${BAR}/categories`]);
    chart(big, 0).categories = many.slice(0, 200);
    chart(big, 0).series[0]!.values = many.slice(0, 200).map(() => 1);
    expect(codes(big)).toEqual([]);
  });

  it("chart: 1 to 50 series", () => {
    const d = deck();
    Object.assign(chart(d, 0), { series: [], colors: [] });
    expect(codes(d)).toEqual([`schema/chart-data ${BAR}/series`]);
    const many = Array.from({ length: 51 }, (_, i) => ({ name: `s${i}`, values: [1, 2, 3, 4] }));
    Object.assign(chart(d, 0), { series: many, colors: many.map(() => "#000000") });
    expect(codes(d)).toEqual([`schema/chart-data ${BAR}/series`]);
    Object.assign(chart(d, 0), {
      series: many.slice(0, 50),
      colors: many.slice(0, 50).map(() => "#000000"),
    });
    expect(codes(d)).toEqual([]);
  });

  it("chart: a pie chart has exactly one series", () => {
    const d = deck();
    chart(d, 3).series.push({ name: "Second", values: [1, 1, 1, 1] });
    expect(codes(d)).toEqual([`schema/chart-data ${PIE}/series`]);
  });

  it("chart: every series has one value per category", () => {
    const d = deck();
    chart(d, 0).series[1]!.values.push(1);
    chart(d, 3).series[0]!.values.pop();
    expect(codes(d)).toEqual([
      `schema/chart-data ${BAR}/series/1/values`,
      `schema/chart-data ${PIE}/series/0/values`,
    ]);
  });

  it("chart: values are finite numbers or null (non-finite is a structural error)", () => {
    const d = deck();
    chart(d, 0).series[0]!.values[0] = Number.POSITIVE_INFINITY;
    expect(codes(d)).toEqual([`schema/invalid-type ${BAR}/series/0/values/0`]);
    const text = deck();
    (chart(text, 0).series[0]!.values as unknown[])[0] = "1";
    expect(codes(text)).toEqual([`schema/invalid-type ${BAR}/series/0/values/0`]);
  });

  it("chart: pie values have no gaps and no negatives, and their sum is above 0", () => {
    const d = deck();
    chart(d, 3).series[0]!.values = [10, null, -1, 5];
    expect(codes(d)).toEqual([
      `schema/chart-data ${PIE}/series/0/values/1`,
      `schema/chart-data ${PIE}/series/0/values/2`,
    ]);
    chart(d, 3).series[0]!.values = [0, 0, 0, 0];
    expect(codes(d)).toEqual([`schema/chart-data ${PIE}/series/0/values`]);
  });

  it("chart: colors: one per series for bar and line, one per category for pie", () => {
    const d = deck();
    chart(d, 0).colors.pop();
    chart(d, 2).colors.push("#000000");
    chart(d, 3).colors = ["#000000"];
    expect(codes(d)).toEqual([
      `schema/chart-data ${BAR}/colors`,
      "schema/chart-data /slides/2/elements/0/colors",
      `schema/chart-data ${PIE}/colors`,
    ]);
  });

  it("chart: titles, axis titles, series names and categories are at most 500 characters", () => {
    const d = deck();
    const long = "x".repeat(501);
    Object.assign(chart(d, 0), { title: long, categoryAxisTitle: long, valueAxisTitle: long });
    chart(d, 0).series[0]!.name = long;
    chart(d, 0).categories[2] = long;
    expect(codes(d)).toEqual([
      `schema/chart-data ${BAR}/title`,
      `schema/chart-data ${BAR}/categoryAxisTitle`,
      `schema/chart-data ${BAR}/valueAxisTitle`,
      `schema/chart-data ${BAR}/series/0/name`,
      `schema/chart-data ${BAR}/categories/2`,
    ]);
    const ok = deck();
    Object.assign(chart(ok, 0), { title: "x".repeat(500) });
    expect(codes(ok)).toEqual([]);
  });

  it("chart: w > 0 and h > 0", () => {
    const d = deck();
    Object.assign(chart(d, 0), { w: 0, h: 0 });
    expect(codes(d)).toEqual([`schema/chart-data ${BAR}/w`, `schema/chart-data ${BAR}/h`]);
  });

  it("chart: per-kind fields: direction and grouping only on bar, axis titles not on pie", () => {
    const d = deck();
    Object.assign(chart(d, 2), { direction: "horizontal", grouping: "stacked" });
    Object.assign(chart(d, 3), { categoryAxisTitle: "x", valueAxisTitle: "y" });
    expect(codes(d)).toEqual([
      "schema/unknown-field /slides/2/elements/0/direction",
      "schema/unknown-field /slides/2/elements/0/grouping",
      `schema/unknown-field ${PIE}/categoryAxisTitle`,
      `schema/unknown-field ${PIE}/valueAxisTitle`,
    ]);
  });

  it("chart: kind only on bar series; a bar chart keeps a bar series; lines need vertical bars", () => {
    const d = deck();
    chart(d, 2).series[0]!.kind = "line";
    chart(d, 3).series[0]!.kind = "bar";
    expect(codes(d)).toEqual([
      "schema/chart-data /slides/2/elements/0/series/0/kind",
      `schema/chart-data ${PIE}/series/0/kind`,
    ]);
    const allLines = deck();
    for (const s of chart(allLines, 0).series) s.kind = "line";
    expect(codes(allLines)).toEqual([`schema/chart-data ${BAR}/series`]);
    const horizontal = deck();
    chart(horizontal, 1).series[0]!.kind = "line";
    expect(codes(horizontal)).toEqual(["schema/chart-data /slides/1/elements/0/direction"]);
  });

  it("chart: axis and showLine only on line series; one series stays on the primary axis", () => {
    const d = deck();
    Object.assign(chart(d, 0).series[0]!, { axis: "secondary", showLine: false });
    expect(codes(d)).toEqual([
      `schema/chart-data ${BAR}/series/0/axis`,
      `schema/chart-data ${BAR}/series/0/showLine`,
    ]);
    const line = deck();
    for (const s of chart(line, 2).series) s.axis = "secondary";
    expect(codes(line)).toEqual(["schema/chart-data /slides/2/elements/0/series"]);
  });

  it("chart: series dataLabels not on pie; normalize drops one equal to the chart", () => {
    const d = deck();
    chart(d, 3).series[0]!.dataLabels = false;
    expect(codes(d)).toEqual([`schema/chart-data ${PIE}/series/0/dataLabels`]);
    const same = deck();
    chart(same, 0).series[1]!.dataLabels = true;
    expect(validate(same).ok).toBe(true);
    expect(chart(normalize(same), 0).series[1]).not.toHaveProperty("dataLabels");
    const other = deck();
    chart(other, 0).series[1]!.dataLabels = false;
    expect(chart(normalize(other), 0).series[1]).toMatchObject({ dataLabels: false });
  });

  it("chart: secondary axis fields need a series on the secondary axis", () => {
    const d = deck();
    Object.assign(chart(d, 2), {
      secondaryAxisTitle: "x",
      secondaryValueFormat: "0%",
      secondaryValueAxis: false,
    });
    expect(codes(d)).toEqual([
      "schema/chart-data /slides/2/elements/0/secondaryAxisTitle",
      "schema/chart-data /slides/2/elements/0/secondaryValueFormat",
      "schema/chart-data /slides/2/elements/0/secondaryValueAxis",
    ]);
    const long = deck();
    chart(long, 4).secondaryAxisTitle = "x".repeat(501);
    expect(codes(long)).toEqual(["schema/chart-data /slides/4/elements/0/secondaryAxisTitle"]);
  });

  it("chart: overlap only with clustered bars; gapWidth and overlap are integers in range", () => {
    const d = deck();
    chart(d, 1).overlap = 10;
    expect(codes(d)).toEqual(["schema/chart-data /slides/1/elements/0/overlap"]);
    const range = deck();
    Object.assign(chart(range, 4), { gapWidth: 501, overlap: 100.5 });
    expect(codes(range)).toEqual([
      "schema/invalid-value /slides/4/elements/0/gapWidth",
      "schema/invalid-type /slides/4/elements/0/overlap",
    ]);
  });

  it("chart: number formats are the three percent codes; axis fields not on pie", () => {
    const d = deck();
    chart(d, 0).valueFormat = "0.000%" as never;
    expect(codes(d)).toEqual([`schema/invalid-value ${BAR}/valueFormat`]);
    const pie = deck();
    Object.assign(chart(pie, 3), { valueAxis: false, gridlines: false, gapWidth: 10 });
    expect(codes(pie)).toEqual([
      `schema/unknown-field ${PIE}/gapWidth`,
      `schema/unknown-field ${PIE}/valueAxis`,
      `schema/unknown-field ${PIE}/gridlines`,
    ]);
  });

  it("chart: scale rules: min < max, majorUnit > 0, at most 1000 ticks; secondaryScale needs a secondary series", () => {
    const d = deck();
    chart(d, 0).valueScale = { min: 10, max: 10 };
    chart(d, 2).valueScale = { majorUnit: 0 };
    chart(d, 2).secondaryScale = { max: 1 };
    expect(codes(d)).toEqual([
      `schema/chart-data ${BAR}/valueScale`,
      "schema/chart-data /slides/2/elements/0/secondaryScale",
      "schema/chart-data /slides/2/elements/0/valueScale/majorUnit",
    ]);
    const many = deck();
    chart(many, 0).valueScale = { min: 0, max: 1001, majorUnit: 1 };
    expect(codes(many)).toEqual([`schema/chart-data ${BAR}/valueScale/majorUnit`]);
    chart(many, 0).valueScale = { min: 0, max: 1000, majorUnit: 1 };
    expect(codes(many)).toEqual([]);
  });

  it("chart: the scale rules use the effective low end: 0 for non-negative axes (B2)", () => {
    const d = deck();
    // Slide 2 (line chart) has non-negative values only: the axis starts at 0.
    chart(d, 2).valueScale = { max: 0 };
    expect(codes(d)).toEqual(["schema/chart-data /slides/2/elements/0/valueScale"]);
    chart(d, 2).valueScale = { max: -5 };
    expect(codes(d)).toEqual(["schema/chart-data /slides/2/elements/0/valueScale"]);
    chart(d, 2).valueScale = { max: 2000, majorUnit: 1 };
    expect(codes(d)).toEqual(["schema/chart-data /slides/2/elements/0/valueScale/majorUnit"]);
    // The same as before normalization: explicit min 0 gives the same verdict.
    chart(d, 2).valueScale = { min: 0, max: 2000, majorUnit: 1 };
    expect(codes(d)).toEqual(["schema/chart-data /slides/2/elements/0/valueScale/majorUnit"]);
    // Slide 0 has a negative value: no implied low end, max -5 alone is allowed.
    const negative = deck();
    chart(negative, 0).valueScale = { max: -5 };
    expect(codes(negative)).toEqual([]);
  });

  it("chart: majorUnit is bounded over the data range when min or max is automatic (N2)", () => {
    const d = deck();
    // Slide 2 values reach 171: 0..171 with step 0.1 is 1710 ticks.
    chart(d, 2).valueScale = { majorUnit: 0.1 };
    expect(codes(d)).toEqual(["schema/chart-data /slides/2/elements/0/valueScale/majorUnit"]);
    chart(d, 2).valueScale = { majorUnit: 0.2 };
    expect(codes(d)).toEqual([]);
    // Stacks count: slide 1 stacks reach 1000007.5.
    const stacked = deck();
    chart(stacked, 1).valueScale = { majorUnit: 1000 };
    expect(codes(stacked)).toEqual(["schema/chart-data /slides/1/elements/0/valueScale/majorUnit"]);
  });

  it("chart: label positions fit the series: bars, stacked bars, lines, pie", () => {
    const d = deck();
    chart(d, 0).series[0]!.labelPosition = "t";
    chart(d, 1).series[0]!.labelPosition = "outEnd";
    chart(d, 2).series[0]!.labelPosition = "inBase";
    chart(d, 3).series[0]!.labelPosition = "inBase";
    expect(codes(d)).toEqual([
      `schema/chart-data ${BAR}/series/0/labelPosition`,
      "schema/chart-data /slides/1/elements/0/series/0/labelPosition",
      "schema/chart-data /slides/2/elements/0/series/0/labelPosition",
      `schema/chart-data ${PIE}/series/0/labelPosition`,
    ]);
  });

  it("chart: categoryAxis and scales only on bar and line", () => {
    const d = deck();
    Object.assign(chart(d, 3), { categoryAxis: false, valueScale: { max: 1 } });
    expect(codes(d)).toEqual([
      `schema/unknown-field ${PIE}/categoryAxis`,
      `schema/unknown-field ${PIE}/valueScale`,
    ]);
  });

  it("chart: normalize drops default label positions, min 0 of non-negative axes and empty scales", () => {
    const d = deck();
    chart(d, 0).series[0]!.labelPosition = "outEnd";
    chart(d, 2).series[0]!.labelPosition = "r";
    chart(d, 1).valueScale = { min: 0, max: 2000000 };
    chart(d, 2).valueScale = { min: 0 };
    chart(d, 0).valueScale = { min: 0 };
    const n = normalize(d);
    expect(chart(n, 0).series[0]).not.toHaveProperty("labelPosition");
    expect(chart(n, 2).series[0]).not.toHaveProperty("labelPosition");
    expect(chart(n, 1).valueScale).toEqual({ max: 2000000 });
    expect(chart(n, 2)).not.toHaveProperty("valueScale");
    // Slide 0 has a negative value: min 0 is a real choice there.
    expect(chart(n, 0).valueScale).toEqual({ min: 0 });
  });

  it("chart: strings follow the character rules; unknown fields and kinds are rejected", () => {
    const d = deck();
    chart(d, 0).title = "a\u0007b";
    Object.assign(chart(d, 3), { rotation: 10 });
    expect(codes(d)).toEqual([
      `schema/invalid-value ${BAR}/title`,
      `schema/unknown-field ${PIE}/rotation`,
    ]);
    const kind = deck();
    Object.assign(chart(kind, 0), { chart: "area" });
    expect(codes(kind)).toEqual([`schema/invalid-value ${BAR}/chart`]);
  });
});

describe("chart: outline (04-semantic.md, ChartValue)", () => {
  it("chart: outline gives the data without geometry, colors and text style", () => {
    expect(chartOutliner.outline(chart(deck(), 0))).toEqual({
      id: "e1",
      type: "chart",
      chart: {
        chart: "bar",
        categories: ["Q1", "Q2", "Q3", "Q4"],
        series: [
          { name: "2025", values: [12.5, 18, null, 21.75] },
          { name: "2026", values: [-3.25, 22, 30, 0.1] },
        ],
        title: "Revenue & costs <by quarter>",
        legend: "bottom",
        dataLabels: true,
        categoryAxisTitle: "Quarter",
        valueAxisTitle: 'Million "USD"',
      },
    });
  });

  it("chart: a missing legend is given as none; bar fields only on bar", () => {
    expect(chartOutliner.outline(chart(deck(), 1, 1)).chart).toEqual({
      chart: "bar",
      categories: ["A", "B"],
      series: [{ name: "Only", values: [1, 2] }],
      legend: "none",
      direction: "horizontal",
      valueAxisTitle: "Count",
    });
    expect(chartOutliner.outline(chart(deck(), 3, 1)).chart).toEqual({
      chart: "pie",
      categories: ["All"],
      series: [{ name: "Whole", values: [1] }],
      legend: "none",
    });
  });

  it("chart: outline keeps series kind, axis and number formats, not styling", () => {
    expect(chartOutliner.outline(chart(deck(), 4)).chart).toEqual({
      chart: "bar",
      categories: ["Q1", "Q2", "Q3"],
      series: [
        { name: "План", values: [120, 135, 150] },
        { name: "Факт", values: [110, 140, null] },
        { name: "Delta", values: [-0.0833, 0.037, 0.0667], kind: "line", axis: "secondary" },
        { name: "Affinity", values: [0.95, 1.17, 1.05], kind: "line", axis: "secondary" },
      ],
      title: "План и факт",
      legend: "bottom",
      secondaryAxisTitle: "Доля",
      secondaryValueFormat: "0%",
    });
    expect(chartOutliner.outline(chart(deck(), 4, 1)).chart).toMatchObject({
      grouping: "percentStacked",
      valueFormat: "0%",
      dataLabels: true,
    });
  });

  it("chart: a chart with a slot label becomes a slot value", () => {
    const d = deck();
    chart(d, 3).slot = "chart";
    const slide = outline(d).slides[3]!;
    expect(slide.slots).toEqual({ chart: chartOutliner.outline(chart(deck(), 3)).chart });
    expect(slide.elements?.map((e) => e.id)).toEqual(["e7"]);
  });
});

describe("chart: round-trip (G2)", () => {
  it("chart: reference deck: every kind, both directions and groupings, gaps, legends, titles, labels", async () => {
    const d = deck();
    const exported = await exportPptx(d, createMemoryAssetStore());
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    const imported = await importPptx(exported.value);
    if (!imported.ok) throw new Error(JSON.stringify(imported.diagnostics));
    expect(imported.diagnostics).toEqual([]);
    expect(normalize(imported.value.deck)).toEqual(d);
  });

  it("chart: exporting the imported deck gives the same bytes", async () => {
    const first = await exportPptx(deck(), createMemoryAssetStore());
    if (!first.ok) throw new Error("export failed");
    const imported = await importPptx(first.value);
    if (!imported.ok) throw new Error("import failed");
    const second = await exportPptx(normalize(imported.value.deck), createMemoryAssetStore());
    expect(second.ok && second.value).toEqual(first.value);
  });

  it("chart: random charts of every kind come back equal", { timeout: 120_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(arbChart, async (element) => {
        const d = normalize({
          ...deck(),
          slides: [{ id: "s1", background: { color: "#FFFFFF" }, elements: [element] }],
        } as Deck);
        // Every chart the rules accept round-trips; rejected scales must stay rejected.
        const verdict = validate(d);
        const scaleOnly = verdict.diagnostics.every((x) => /Scale|scale/.test(x.message));
        expect(verdict.ok || scaleOnly, JSON.stringify(verdict.diagnostics)).toBe(true);
        if (!verdict.ok) return;
        const exported = await exportPptx(d, createMemoryAssetStore());
        if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
        const imported = await importPptx(exported.value);
        if (!imported.ok) throw new Error(JSON.stringify(imported.diagnostics));
        expect(normalize(imported.value.deck)).toEqual(d);
      }),
      { numRuns: 60 },
    );
  });

  it("chart: categories with leading, trailing and repeated spaces come back as they are", async () => {
    const d = deck();
    chart(d, 0).categories = [" a ", "b  c", "  ", ""];
    const exported = await exportPptx(d, createMemoryAssetStore());
    if (!exported.ok) throw new Error("export failed");
    const imported = await importPptx(exported.value);
    if (!imported.ok) throw new Error("import failed");
    expect(imported.diagnostics).toEqual([]);
    expect(chart(normalize(imported.value.deck), 0).categories).toEqual([" a ", "b  c", "  ", ""]);
  });
});
