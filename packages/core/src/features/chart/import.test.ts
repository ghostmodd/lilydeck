/**
 * features/chart.md, "Импорт": one hand-built pptx per row of the import table
 * (decisions.md I66: built by `pptx_builder` while the test runs).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME_ELEMENTS,
  buildPptx,
  importError,
  importOk,
  importTree,
  sp,
  xfrm,
  type Box,
  type Rel,
} from "../../../test/support/pptx_builder.ts";
import type { ImportContext } from "../../import/contract.ts";
import { importPptx } from "../../import/index.ts";
import { CONTENT_TYPE } from "../../internal/ooxml/vocabulary.ts";
import { elements, parseXml } from "../../internal/xml/index.ts";
import { chartImporter } from "./import.ts";
import {
  COMBO_CATEGORIES,
  COMBO_SERIES,
  POWERPOINT_COMBO_XML,
  POWERPOINT_CATEGORIES,
  POWERPOINT_CHART_RELS,
  POWERPOINT_CHART_XML,
  POWERPOINT_FRAME,
  POWERPOINT_SERIES,
} from "./fixtures/powerpoint_chart.ts";

const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const NAMESPACES =
  `xmlns:c="${C}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const CHART_PART = "ppt/charts/chart1.xml";
const CHART_REL: Rel = { id: "rIdC", type: "chart", target: "../charts/chart1.xml" };
const BOX: Box = { x: 10, y: 20, w: 100, h: 50 };
const AT = "/slides/0/elements/0";
/** Accents of `DEFAULT_THEME_ELEMENTS`, in order. */
const ACCENTS = ["#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"];
/** Default text style with the theme of the builder: minor font Verdana. */
const DEFAULT_STYLE = { font: "Verdana", size: 12, color: "#595959" };

function frame(box: Box = BOX, rid = "rIdC"): string {
  return (
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>' +
    `${xfrm(box, "p:xfrm")}<a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

const pts = (values: readonly (string | number | null)[]) =>
  values.map((v, i) => (v === null ? "" : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join("");
const strCache = (values: readonly string[]) =>
  `<c:strRef><c:f>Sheet1!$A$2</c:f><c:strCache><c:ptCount val="${values.length}"/>${pts(values)}</c:strCache></c:strRef>`;
const numCache = (values: readonly (number | null)[], format = "General") =>
  `<c:numRef><c:f>Sheet1!$B$2</c:f><c:numCache><c:formatCode>${format}</c:formatCode><c:ptCount val="${values.length}"/>${pts(values)}</c:numCache></c:numRef>`;

interface SerSpec {
  name?: string;
  values?: readonly (number | null)[];
  cat?: string;
  /** Children between `c:tx` and `c:cat` (`c:spPr`, `c:marker`, `c:dPt`, …). */
  props?: string;
  /** Children after `c:val`. */
  after?: string;
  val?: string;
}

function ser(i: number, spec: SerSpec = {}): string {
  const name = spec.name ?? `S${i + 1}`;
  return (
    `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${strCache([name])}</c:tx>${spec.props ?? ""}` +
    `<c:cat>${spec.cat ?? strCache(["A", "B", "C"])}</c:cat>` +
    `<c:val>${spec.val ?? numCache(spec.values ?? [1, 2, 3])}</c:val>${spec.after ?? ""}</c:ser>`
  );
}

const AXES = '<c:axId val="1"/><c:axId val="2"/>';
const AXIS_PARTS =
  '<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>' +
  '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="1"/></c:valAx>';
/** A second axis pair as PowerPoint writes it: hidden category axis, value axis crossing at max. */
const SECONDARY_AXES = '<c:axId val="3"/><c:axId val="4"/>';
const SECONDARY_PARTS =
  '<c:valAx><c:axId val="4"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="r"/><c:crossAx val="3"/><c:crosses val="max"/></c:valAx>' +
  '<c:catAx><c:axId val="3"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="b"/><c:crossAx val="4"/></c:catAx>';

const bar = (series: string, extra = "", axes = AXIS_PARTS) =>
  `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}${extra}${AXES}</c:barChart>${axes}`;
const line = (series: string, extra = "") =>
  `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}${extra}${AXES}</c:lineChart>${AXIS_PARTS}`;
const pie = (series: string, extra = "") =>
  `<c:pieChart><c:varyColors val="1"/>${series}${extra}<c:firstSliceAng val="0"/></c:pieChart>`;

interface ChartSpec {
  /** `c:chart` children before `c:plotArea` (`c:title`, `c:autoTitleDeleted`). */
  before?: string;
  /** `c:chart` children after `c:plotArea` (`c:legend`, `c:dispBlanksAs`). */
  after?: string;
  /** `c:chartSpace` children after `c:chart` (`c:txPr`). */
  space?: string;
}

const chartXml = (plot: string, spec: ChartSpec = {}) =>
  `<?xml version="1.0" encoding="UTF-8"?><c:chartSpace ${NAMESPACES}><c:chart>${spec.before ?? '<c:autoTitleDeleted val="1"/>'}` +
  `<c:plotArea><c:layout/>${plot}</c:plotArea>${spec.after ?? '<c:dispBlanksAs val="gap"/>'}</c:chart>${spec.space ?? ""}</c:chartSpace>`;

/** One slide with one chart frame; returns the elements and the diagnostics. */
async function importChart(plot: string, spec: ChartSpec & { frame?: string; rels?: Rel[] } = {}) {
  return importTree(spec.frame ?? frame(), {
    slide: { rels: spec.rels ?? [CHART_REL] },
    parts: [{ name: CHART_PART, data: chartXml(plot, spec), contentType: CONTENT_TYPE.chart }],
  });
}

const base = {
  id: "e1",
  type: "chart",
  x: 10,
  y: 20,
  w: 100,
  h: 50,
  categories: ["A", "B", "C"],
  textStyle: DEFAULT_STYLE,
};

describe("chart: import (features/chart.md, Импорт)", () => {
  it("chart import: matches only graphic frames with chart data", () => {
    const node = (xml: string) => {
      const parsed = parseXml(
        new TextEncoder().encode(
          `<p:spTree xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ${NAMESPACES}>${xml}</p:spTree>`,
        ),
      );
      if (!parsed.ok) throw new Error("not well-formed");
      return elements(parsed.value)[0]!;
    };
    const context = {} as ImportContext;
    expect(chartImporter.matches(node(frame()), context)).toBe(true);
    const table = frame().replace(C, "http://schemas.openxmlformats.org/drawingml/2006/table");
    expect(chartImporter.matches(node(table), context)).toBe(false);
    expect(chartImporter.matches(node(sp()), context)).toBe(false);
  });

  it("chart import: a plot area with one c:barChart becomes a bar chart", async () => {
    const { elements, codes } = await importChart(bar(ser(0) + ser(1, { values: [4, 5, 6] })));
    expect(codes).toEqual([]);
    expect(elements).toEqual([
      {
        ...base,
        chart: "bar",
        series: [
          { name: "S1", values: [1, 2, 3] },
          { name: "S2", values: [4, 5, 6] },
        ],
        colors: [ACCENTS[0], ACCENTS[1]],
      },
    ]);
  });

  it("chart import: c:lineChart and c:pieChart; bar direction and stacking", async () => {
    const lineChart = await importChart(
      line(
        ser(0, {
          props: '<c:marker><c:symbol val="none"/></c:marker>',
          after: '<c:smooth val="0"/>',
        }),
      ),
    );
    expect(lineChart.codes).toEqual([]);
    expect(lineChart.elements[0]).toMatchObject({ chart: "line", colors: [ACCENTS[0]] });
    const pieChart = await importChart(pie(ser(0)));
    expect(pieChart.codes).toEqual([]);
    expect(pieChart.elements[0]).toMatchObject({ chart: "pie", colors: ACCENTS.slice(0, 3) });
    const horizontal = await importChart(
      bar(ser(0)).replace(
        '<c:barDir val="col"/><c:grouping val="clustered"/>',
        '<c:barDir val="bar"/><c:grouping val="stacked"/>',
      ),
    );
    expect(horizontal.elements[0]).toMatchObject({ direction: "horizontal", grouping: "stacked" });
  });

  it("chart import: percent stacking becomes percentStacked", async () => {
    const { elements, codes } = await importChart(
      bar(ser(0) + ser(1), '<c:gapWidth val="50"/><c:overlap val="100"/>').replace(
        '<c:grouping val="clustered"/>',
        '<c:grouping val="percentStacked"/>',
      ),
    );
    expect(elements[0]).toMatchObject({ grouping: "percentStacked", gapWidth: 50 });
    expect(elements[0]).not.toHaveProperty("overlap");
    expect(codes).toEqual([]);
  });

  it("chart import: multi-level categories give the lowest level with import/chart-degraded", async () => {
    const multi =
      '<c:multiLvlStrRef><c:f>Sheet1!$A$2:$B$4</c:f><c:multiLvlStrCache><c:ptCount val="3"/>' +
      `<c:lvl>${pts(["Jan", "Feb", "Mar"])}</c:lvl><c:lvl>${pts(["Q1", null, null])}</c:lvl>` +
      "</c:multiLvlStrCache></c:multiLvlStrRef>";
    const { elements, codes } = await importChart(bar(ser(0, { cat: multi })));
    expect(elements[0]).toMatchObject({ categories: ["Jan", "Feb", "Mar"] });
    expect(codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it("chart import: numeric categories become strings", async () => {
    const numeric = `<c:numRef><c:f>Sheet1!$A$2</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="3"/>${pts([2024, 2025, 2026.5])}</c:numCache></c:numRef>`;
    const { elements, codes } = await importChart(bar(ser(0, { cat: numeric })));
    expect(elements[0]).toMatchObject({ categories: ["2024", "2025", "2026.5"] });
    expect(codes).toEqual([]);
    const literal = `<c:numLit><c:ptCount val="3"/>${pts([1, 2, 3])}</c:numLit>`;
    expect((await importChart(bar(ser(0, { cat: literal })))).elements[0]).toMatchObject({
      categories: ["1", "2", "3"],
    });
  });

  it("chart import: series without a color take theme accents in series order, cyclically", async () => {
    const series = Array.from({ length: 7 }, (_, i) => ser(i)).join("");
    const { elements, codes } = await importChart(bar(series));
    expect(elements[0]).toMatchObject({ colors: [...ACCENTS, ACCENTS[0]] });
    expect(codes).toEqual([]);
    // Explicit colors win; scheme colors resolve through the theme.
    const explicit = await importChart(
      bar(
        ser(0, { props: '<c:spPr><a:solidFill><a:srgbClr val="123456"/></a:solidFill></c:spPr>' }) +
          ser(1, {
            props: '<c:spPr><a:solidFill><a:schemeClr val="accent6"/></a:solidFill></c:spPr>',
          }),
      ),
    );
    expect(explicit.elements[0]).toMatchObject({ colors: ["#123456", ACCENTS[5]] });
  });

  it("chart import: a theme without accents gives #000000 with import/color-fallback", async () => {
    const imported = await importOk(
      buildPptx({
        themeElements: null,
        slides: [{ tree: frame(), rels: [CHART_REL] }],
        parts: [{ name: CHART_PART, data: chartXml(bar(ser(0))), contentType: CONTENT_TYPE.chart }],
      }),
    );
    expect(imported.deck.slides[0]?.elements[0]).toMatchObject({ colors: ["#000000"] });
    expect(imported.codes).toContain(`import/color-fallback ${AT}`);
  });

  it("chart import: text style from c:chartSpace/c:txPr; the title size is not read", async () => {
    const txPr =
      '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1050"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill>' +
      '<a:latin typeface="Georgia"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>';
    const title =
      '<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="4000"/></a:pPr><a:r><a:rPr sz="4000"/><a:t>Big</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>';
    const { elements, codes } = await importChart(bar(ser(0)), { space: txPr, before: title });
    expect(elements[0]).toMatchObject({
      title: "Big",
      textStyle: { font: "Georgia", size: 10.5, color: "#1F2933" },
    });
    expect(codes).toEqual([]);
    const theme = await importChart(bar(ser(0)), {
      space:
        '<c:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr sz="900"><a:latin typeface="+mj-lt"/></a:defRPr></a:pPr></a:p></c:txPr>',
    });
    expect(theme.elements[0]).toMatchObject({
      textStyle: { font: "Georgia", size: 9, color: "#595959" },
    });
  });

  it("chart import: without a text style: theme minor font, size 12, #595959", async () => {
    const { elements } = await importChart(bar(ser(0)));
    expect(elements[0]).toMatchObject({ textStyle: DEFAULT_STYLE });
  });

  it("chart import: a value count other than the category count: gaps or cut values, import/chart-degraded", async () => {
    const { elements, codes } = await importChart(
      bar(ser(0, { values: [1, 2] }) + ser(1, { values: [1, 2, 3, 4] })),
    );
    expect(elements[0]).toMatchObject({
      series: [
        { name: "S1", values: [1, 2, null] },
        { name: "S2", values: [1, 2, 3] },
      ],
    });
    expect(codes).toEqual([`import/chart-degraded ${AT}`]);
    const pieChart = await importChart(pie(ser(0, { values: [1, 2] })));
    expect(pieChart.elements).toEqual([]);
    expect(pieChart.codes).toEqual(["import/chart-dropped /slides/0"]);
  });

  it("chart import: a pie with gaps, negative values or zero sum is dropped with import/chart-dropped", async () => {
    for (const values of [
      [1, null, 3],
      [1, -2, 3],
      [0, 0, 0],
    ]) {
      const { elements, codes } = await importChart(pie(ser(0, { values })));
      expect(elements, JSON.stringify(values)).toEqual([]);
      expect(codes).toEqual(["import/chart-dropped /slides/0"]);
    }
  });

  it("chart import: rotation or flip of the frame is ignored with import/chart-degraded", async () => {
    for (const box of [
      { ...BOX, rot: 30 },
      { ...BOX, flipH: true },
    ]) {
      const { elements, codes } = await importChart(bar(ser(0)), { frame: frame(box) });
      expect(elements[0]).toMatchObject({ x: 10, y: 20, w: 100, h: 50 });
      expect(elements[0]).not.toHaveProperty("rotation");
      expect(codes).toEqual([`import/chart-degraded ${AT}`]);
    }
  });

  it("chart import: trendlines, error bars, secondary axis, number formats and markers are dropped with import/chart-degraded", async () => {
    const cases: [string, string][] = [
      [
        "trendline",
        bar(ser(0, { props: '<c:trendline><c:trendlineType val="linear"/></c:trendline>' })),
      ],
      [
        "error bars",
        bar(
          ser(0, {
            props:
              '<c:errBars><c:errDir val="y"/><c:errBarType val="both"/><c:errValType val="stdErr"/></c:errBars>',
          }),
        ),
      ],
      [
        "bars on a secondary axis",
        bar(ser(0)) +
          `<c:barChart><c:barDir val="col"/>${ser(1)}${SECONDARY_AXES}</c:barChart>${SECONDARY_PARTS}`,
      ],
      [
        "stacked line",
        line(ser(0, { props: '<c:marker><c:symbol val="none"/></c:marker>' })).replace(
          '<c:grouping val="standard"/>',
          '<c:grouping val="stacked"/>',
        ),
      ],
      ["value format", bar(ser(0, { val: numCache([1, 2, 3], "0.000") }))],
      [
        "axis format",
        bar(
          ser(0),
          "",
          AXIS_PARTS.replace(
            '<c:crossAx val="1"/>',
            '<c:numFmt formatCode="0.000" sourceLinked="0"/><c:crossAx val="1"/>',
          ),
        ),
      ],
      ["markers", line(ser(0, { props: '<c:marker><c:symbol val="circle"/></c:marker>' }))],
    ];
    for (const [label, plot] of cases) {
      const { elements, codes } = await importChart(plot);
      expect(elements, label).toHaveLength(1);
      expect(codes, label).toEqual([`import/chart-degraded ${AT}`]);
    }
  });

  it("chart import: 3-D variants, several kinds in one plot area and other kinds are dropped with import/chart-dropped", async () => {
    const bar3d = `<c:bar3DChart><c:barDir val="col"/><c:grouping val="clustered"/>${ser(0)}${AXES}</c:bar3DChart>${AXIS_PARTS}`;
    const combo = `<c:barChart><c:barDir val="col"/>${ser(0)}${AXES}</c:barChart>${pie(ser(1))}${AXIS_PARTS}`;
    const area = `<c:areaChart><c:grouping val="standard"/>${ser(0)}${AXES}</c:areaChart>${AXIS_PARTS}`;
    const doughnut = `<c:doughnutChart><c:varyColors val="1"/>${ser(0)}<c:holeSize val="50"/></c:doughnutChart>`;
    for (const plot of [bar3d, combo, area, doughnut]) {
      const { elements, codes } = await importChart(plot);
      expect(elements).toEqual([]);
      expect(codes).toEqual(["import/chart-dropped /slides/0"]);
    }
  });

  it("chart import: data only in an external workbook, without a cache, drop the chart", async () => {
    const noCache = "<c:numRef><c:f>[1]Sheet1!$B$2:$B$4</c:f></c:numRef>";
    const values = await importChart(bar(ser(0, { val: noCache })));
    expect(values.elements).toEqual([]);
    expect(values.codes).toEqual(["import/chart-dropped /slides/0"]);
    const categories = await importChart(
      bar(ser(0, { cat: "<c:strRef><c:f>Sheet1!$A$2</c:f></c:strRef>" })),
    );
    expect(categories.codes).toEqual(["import/chart-dropped /slides/0"]);
  });

  it("chart import: values from literals; gaps; blanks shown as zero; no categories give 1, 2, …", async () => {
    const literal = `<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="3"/>${pts([1.5, null, -2])}</c:numLit>`;
    const gaps = await importChart(bar(ser(0, { val: literal })));
    expect(gaps.elements[0]).toMatchObject({ series: [{ name: "S1", values: [1.5, null, -2] }] });
    const zero = await importChart(bar(ser(0, { val: literal })), {
      after: '<c:dispBlanksAs val="zero"/>',
    });
    expect(zero.elements[0]).toMatchObject({ series: [{ name: "S1", values: [1.5, 0, -2] }] });
    const noCategories = (await importChart(bar(ser(0).replace(/<c:cat>.*<\/c:cat>/, ""))))
      .elements[0];
    expect(noCategories).toMatchObject({ categories: ["1", "2", "3"] });
  });

  it("chart import: title, legend, data labels and axis titles", async () => {
    const plot = bar(
      ser(0),
      '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>',
      AXIS_PARTS.replace(
        '<c:axPos val="b"/>',
        '<c:axPos val="b"/><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Month</a:t></a:r></a:p></c:rich></c:tx></c:title>',
      ).replace(
        '<c:axPos val="l"/>',
        `<c:axPos val="l"/><c:title><c:tx>${strCache(["Sales"])}</c:tx></c:title>`,
      ),
    );
    const { elements, codes } = await importChart(plot, {
      before:
        "<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Two</a:t></a:r></a:p><a:p><a:r><a:t>lines</a:t></a:r></a:p></c:rich></c:tx></c:title>",
      after: '<c:legend><c:legendPos val="t"/></c:legend><c:dispBlanksAs val="gap"/>',
    });
    expect(codes).toEqual([]);
    expect(elements[0]).toMatchObject({
      title: "Two lines",
      legend: "top",
      dataLabels: true,
      categoryAxisTitle: "Month",
      valueAxisTitle: "Sales",
    });
    // A legend without a position is on the right; top-right becomes right.
    const right = await importChart(bar(ser(0)), { after: "<c:legend/>" });
    expect(right.elements[0]).toMatchObject({ legend: "right" });
    const topRight = await importChart(bar(ser(0)), {
      after: '<c:legend><c:legendPos val="tr"/></c:legend>',
    });
    expect(topRight.elements[0]).toMatchObject({ legend: "right" });
    expect(topRight.codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it("chart import: long names are cut to 500 with import/value-clamped; too many categories are cut to 200", async () => {
    const long = "x".repeat(600);
    const named = await importChart(bar(ser(0, { name: long })));
    expect(named.elements[0]).toMatchObject({ series: [{ name: "x".repeat(500) }] });
    expect(named.codes).toEqual([`import/value-clamped ${AT}`]);
    const labels = Array.from({ length: 205 }, (_, i) => `c${i}`);
    const many = await importChart(
      bar(ser(0, { cat: strCache(labels), values: labels.map((_, i) => i) })),
    );
    const element = many.elements[0] as { categories: string[]; series: { values: unknown[] }[] };
    expect(element.categories).toHaveLength(200);
    expect(element.series[0]?.values).toHaveLength(200);
    expect(many.codes).toEqual([`import/value-clamped ${AT}`]);
  });

  it("chart import: a missing chart part is import/broken-relationship and the chart is dropped", async () => {
    const missing = await importTree(frame(), { slide: { rels: [CHART_REL] } });
    expect(missing.elements).toEqual([]);
    expect(missing.codes).toEqual(["import/broken-relationship /slides/0"]);
    const unknownId = await importChart(bar(ser(0)), { frame: frame(BOX, "rIdX") });
    expect(unknownId.codes).toEqual(["import/broken-relationship /slides/0"]);
    const wrongType = await importChart(bar(ser(0)), {
      rels: [{ ...CHART_REL, type: "image" }],
    });
    expect(wrongType.codes).toEqual(["import/broken-relationship /slides/0"]);
    const unsafe = await importChart(bar(ser(0)), {
      rels: [{ ...CHART_REL, target: "../../../etc/chart1.xml" }],
    });
    expect(unsafe.codes).toEqual(["import/broken-relationship /slides/0"]);
  });

  it("chart import: an external chart relationship is import/external-link-dropped, reported once", async () => {
    const { elements, codes } = await importChart(bar(ser(0)), {
      rels: [{ ...CHART_REL, target: "https://example.com/chart1.xml", external: true }],
    });
    expect(elements).toEqual([]);
    expect(codes).toEqual(["import/external-link-dropped /slides/0"]);
  });

  it("chart import: a chart on a layout is not followed: import/chart-dropped", async () => {
    const imported = await importOk(
      buildPptx({
        themeElements: DEFAULT_THEME_ELEMENTS,
        layout: { tree: frame(), rels: [CHART_REL] },
        slides: [{}],
        parts: [{ name: CHART_PART, data: chartXml(bar(ser(0))), contentType: CONTENT_TYPE.chart }],
      }),
    );
    expect(imported.deck.slides[0]?.elements).toEqual([]);
    expect(imported.codes).toEqual(["import/chart-dropped /slides/0"]);
  });

  it("chart criterion: a chart saved by PowerPoint with an embedded workbook imports with the cached values", async () => {
    const workbook = new TextEncoder().encode("PK-not-a-real-workbook-LILIDECK-MARKER");
    const bytes = buildPptx({
      slides: [
        {
          tree: POWERPOINT_FRAME,
          rels: [{ id: "rId2", type: "chart", target: "../charts/chart1.xml" }],
        },
      ],
      parts: [
        { name: CHART_PART, data: POWERPOINT_CHART_XML, contentType: CONTENT_TYPE.chart },
        { name: "ppt/charts/_rels/chart1.xml.rels", data: POWERPOINT_CHART_RELS },
        { name: "ppt/charts/style1.xml", data: "<!DOCTYPE x><x/>" },
        { name: "ppt/charts/colors1.xml", data: "<!DOCTYPE x><x/>" },
        { name: "ppt/embeddings/Microsoft_Excel_Worksheet.xlsx", data: workbook },
      ],
    });
    // Corrupt the stored workbook: reading it would fail the CRC check of the archive.
    const marker = new TextEncoder().encode("LILIDECK-MARKER");
    const at = bytes.findIndex((_, i) => marker.every((b, j) => bytes[i + j] === b));
    expect(at).toBeGreaterThan(0);
    bytes[at] = 0x21;

    const { deck, codes } = await importOk(bytes);
    expect(codes).toEqual([]);
    expect(deck.slides[0]?.elements).toEqual([
      {
        id: "e1",
        type: "chart",
        x: 66,
        y: 143.75,
        w: 828,
        h: 342.63,
        chart: "bar",
        categories: POWERPOINT_CATEGORIES,
        series: POWERPOINT_SERIES,
        legend: "bottom",
        textStyle: DEFAULT_STYLE,
        colors: ACCENTS.slice(0, 3),
        gapWidth: 219,
        overlap: -27,
      },
    ]);
  });

  it("chart criterion: a PowerPoint combination with lines on a hidden secondary axis imports without loss", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: POWERPOINT_FRAME,
          rels: [{ id: "rId2", type: "chart", target: "../charts/chart1.xml" }],
        },
      ],
      parts: [{ name: CHART_PART, data: POWERPOINT_COMBO_XML, contentType: CONTENT_TYPE.chart }],
    });
    const { deck, codes } = await importOk(bytes);
    expect(codes).toEqual([]);
    expect(deck.slides[0]?.elements[0]).toMatchObject({
      chart: "bar",
      categories: COMBO_CATEGORIES,
      series: [
        COMBO_SERIES[0],
        COMBO_SERIES[1],
        { ...COMBO_SERIES[2], kind: "line", axis: "secondary", showLine: false, dataLabels: true },
        { ...COMBO_SERIES[3], kind: "line", axis: "secondary", showLine: false, dataLabels: true },
      ],
      legend: "bottom",
      colors: ACCENTS.slice(0, 4),
      gapWidth: 219,
      overlap: -27,
      secondaryValueFormat: "0%",
      secondaryValueAxis: false,
    });
    const element = deck.slides[0]?.elements[0] as Record<string, unknown>;
    expect(element).not.toHaveProperty("valueFormat");
    expect(element).not.toHaveProperty("dataLabels");
  });

  it("chart import: bar and line groups combine; series follow c:order across groups", async () => {
    const plot =
      `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${ser(1)}${AXES}</c:barChart>` +
      `<c:lineChart><c:grouping val="standard"/>${ser(0, { props: '<c:marker><c:symbol val="none"/></c:marker>' })}${AXES}</c:lineChart>${AXIS_PARTS}`;
    const { elements, codes } = await importChart(plot);
    expect(codes).toEqual([]);
    expect(elements[0]).toMatchObject({
      chart: "bar",
      series: [
        { name: "S1", kind: "line" },
        { name: "S2", values: [1, 2, 3] },
      ],
    });
    // Only lines on two axes: a line chart with a secondary series.
    const lines =
      `<c:lineChart><c:grouping val="standard"/>${ser(0, { props: '<c:marker><c:symbol val="none"/></c:marker>' })}${AXES}</c:lineChart>` +
      `<c:lineChart><c:grouping val="standard"/>${ser(1, { props: '<c:marker><c:symbol val="none"/></c:marker>' })}${SECONDARY_AXES}</c:lineChart>${AXIS_PARTS}${SECONDARY_PARTS}`;
    const line2 = await importChart(lines);
    expect(line2.codes).toEqual([]);
    expect(line2.elements[0]).toMatchObject({
      chart: "line",
      series: [{ name: "S1" }, { name: "S2", axis: "secondary" }],
    });
  });

  it("chart import: horizontal bars with lines, a third value axis or three groups of a kind are dropped", async () => {
    const horizontal =
      bar(ser(0)).replace('<c:barDir val="col"/>', '<c:barDir val="bar"/>') +
      `<c:lineChart><c:grouping val="standard"/>${ser(1)}${AXES}</c:lineChart>`;
    const third =
      bar(ser(0)) +
      `<c:lineChart><c:grouping val="standard"/>${ser(1)}${SECONDARY_AXES}</c:lineChart>${SECONDARY_PARTS}` +
      `<c:lineChart><c:grouping val="standard"/>${ser(2)}<c:axId val="5"/><c:axId val="6"/></c:lineChart>` +
      '<c:valAx><c:axId val="6"/><c:crossAx val="5"/></c:valAx><c:catAx><c:axId val="5"/><c:crossAx val="6"/></c:catAx>';
    for (const plot of [horizontal, third]) {
      const { elements, codes } = await importChart(plot);
      expect(elements).toEqual([]);
      expect(codes).toEqual(["import/chart-dropped /slides/0"]);
    }
  });

  it("chart import: a line without fill is showLine false; its color comes from the series fill", async () => {
    const props =
      '<c:spPr><a:solidFill><a:srgbClr val="ABCDEF"/></a:solidFill><a:ln w="28575"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>';
    const { elements, codes } = await importChart(line(ser(0, { props })));
    expect(codes).toEqual([]);
    expect(elements[0]).toMatchObject({
      series: [{ name: "S1", showLine: false }],
      colors: ["#ABCDEF"],
    });
  });

  it("chart import: a hidden value axis and no gridlines; secondary gridlines degrade", async () => {
    const hidden = AXIS_PARTS.replace(
      '<c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/>',
      '<c:delete val="1"/><c:axPos val="l"/>',
    );
    const { elements, codes } = await importChart(bar(ser(0), "", hidden));
    expect(codes).toEqual([]);
    expect(elements[0]).toMatchObject({ valueAxis: false, gridlines: false });
    const gridded =
      bar(ser(0)) +
      `<c:lineChart><c:grouping val="standard"/>${ser(1, { props: '<c:marker><c:symbol val="none"/></c:marker>' })}${SECONDARY_AXES}</c:lineChart>` +
      SECONDARY_PARTS.replace('<c:axPos val="r"/>', '<c:axPos val="r"/><c:majorGridlines/>');
    expect((await importChart(gridded)).codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it("chart import: the percent format comes from labels, data or the visible axis", async () => {
    const labels = (format: string) =>
      `<c:dLbls><c:numFmt formatCode="${format}" sourceLinked="0"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;
    const hiddenAxis = AXIS_PARTS.replace(
      '<c:delete val="0"/><c:axPos val="l"/>',
      '<c:delete val="1"/><c:axPos val="l"/>',
    );
    const fromLabels = await importChart(bar(ser(0), labels("0%"), hiddenAxis));
    expect(fromLabels.elements[0]).toMatchObject({ valueFormat: "0%", dataLabels: true });
    expect(fromLabels.codes).toEqual([]);
    const fromData = await importChart(
      bar(ser(0, { val: numCache([0.1, 0.2, 0.3], "0.0%") }), "", hiddenAxis),
    );
    expect(fromData.elements[0]).toMatchObject({ valueFormat: "0.0%" });
    expect(fromData.codes).toEqual([]);
    const fromAxis = await importChart(
      bar(
        ser(0),
        "",
        AXIS_PARTS.replace(
          '<c:crossAx val="1"/></c:valAx>',
          '<c:numFmt formatCode="0.00%" sourceLinked="0"/><c:crossAx val="1"/></c:valAx>',
        ),
      ),
    );
    expect(fromAxis.elements[0]).toMatchObject({ valueFormat: "0.00%" });
    // Labels in 0% over an axis in General: the labels win, and the axis loses its format.
    const conflict = await importChart(bar(ser(0), labels("0%")));
    expect(conflict.elements[0]).toMatchObject({ valueFormat: "0%" });
    expect(conflict.codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it("chart import: labels on some series give series dataLabels", async () => {
    const on =
      '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>';
    const { elements, codes } = await importChart(bar(ser(0) + ser(1, { props: on })));
    expect(codes).toEqual([]);
    expect(elements[0]).toMatchObject({
      series: [{ name: "S1" }, { name: "S2", dataLabels: true }],
    });
    expect(elements[0]).not.toHaveProperty("dataLabels");
  });

  it("chart import: without c:title a one-series chart shows the series name unless it was deleted", async () => {
    const automatic = await importChart(bar(ser(0)), { before: "" });
    expect(automatic.elements[0]).toMatchObject({ title: "S1" });
    const deleted = await importChart(bar(ser(0)), { before: '<c:autoTitleDeleted val="1"/>' });
    expect(deleted.elements[0]).not.toHaveProperty("title");
    const two = await importChart(bar(ser(0) + ser(1)), { before: "" });
    expect(two.elements[0]).not.toHaveProperty("title");
  });

  it("chart import: a series without c:val is all gaps with import/chart-degraded", async () => {
    const { elements, codes } = await importChart(
      bar(ser(0) + ser(1).replace(/<c:val>.*<\/c:val>/, "")),
    );
    expect(elements[0]).toMatchObject({
      series: [{ name: "S1" }, { name: "S2", values: [null, null, null] }],
    });
    expect(codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it("chart import: a zero-size frame is import/element-dropped", async () => {
    const { elements, codes } = await importChart(bar(ser(0)), { frame: frame({ ...BOX, w: 0 }) });
    expect(elements).toEqual([]);
    expect(codes).toEqual(["import/element-dropped /slides/0"]);
  });

  it("chart import: strings from the file are capped in diagnostic data", async () => {
    const long = "x".repeat(5000);
    const kind = await importChart(`<c:${long}Chart>${ser(0)}</c:${long}Chart>`);
    expect(String(kind.diagnostics[0]?.data?.["kind"]).length).toBeLessThanOrEqual(100);
    const legend = await importChart(bar(ser(0)), {
      after: `<c:legend><c:legendPos val="${long}"/></c:legend>`,
    });
    const data = legend.diagnostics.find((d) => d.code === "import/chart-degraded")?.data;
    expect(String(data?.["position"]).length).toBeLessThanOrEqual(100);
  });

  it("chart import: points are charged to the grid budget (limit/grid-cells)", async () => {
    const values = Array.from({ length: 200 }, (_, i) => i);
    const labels = values.map((v) => `c${v}`);
    const series = Array.from({ length: 5 }, (_, i) =>
      ser(i, { cat: strCache(labels), values }),
    ).join("");
    const bytes = buildPptx({
      slides: [{ tree: frame(), rels: [CHART_REL] }],
      parts: [{ name: CHART_PART, data: chartXml(bar(series)), contentType: CONTENT_TYPE.chart }],
    });
    expect(await importError(bytes, { limits: { maxGridCells: 999 } })).toEqual([
      "limit/grid-cells",
    ]);
    expect(
      (await importOk(bytes, { limits: { maxGridCells: 1000 } })).deck.slides[0]?.elements,
    ).toHaveLength(1);
  });

  it("chart import: empty groups never decide the axes; a sole value axis is primary (B1)", async () => {
    const emptyBars =
      `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${AXES}</c:barChart>` +
      `<c:lineChart><c:grouping val="standard"/>${ser(0, { props: '<c:marker><c:symbol val="none"/></c:marker>' })}${SECONDARY_AXES}</c:lineChart>` +
      AXIS_PARTS +
      SECONDARY_PARTS;
    const { elements, codes } = await importChart(emptyBars);
    expect(codes.some((c) => c.startsWith("import/internal-error"))).toBe(false);
    expect(elements[0]).toMatchObject({ chart: "line", series: [{ name: "S1" }] });
    expect((elements[0] as { series: object[] }).series[0]).not.toHaveProperty("axis");
  });

  it("chart import: the 50-series cut leaving only secondary lines keeps them on the primary axis (B1)", async () => {
    const marker = '<c:marker><c:symbol val="none"/></c:marker>';
    const lines = Array.from({ length: 50 }, (_, i) => ser(i, { props: marker })).join("");
    const plot =
      `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${ser(50).replace(/<c:order val="50"\/>/, '<c:order val="99"/>')}${AXES}</c:barChart>` +
      `<c:lineChart><c:grouping val="standard"/>${lines}${SECONDARY_AXES}</c:lineChart>` +
      AXIS_PARTS +
      SECONDARY_PARTS;
    const { elements, codes } = await importChart(plot);
    expect(codes).toContain(`import/value-clamped ${AT}`);
    expect(codes.some((c) => c.startsWith("import/internal-error"))).toBe(false);
    const element = elements[0] as { chart: string; series: Record<string, unknown>[] };
    expect(element.chart).toBe("line");
    expect(element.series).toHaveLength(50);
    expect(element.series.some((s) => "axis" in s)).toBe(false);
  });

  it("chart import: two primary bar groups with different grouping are merged with import/chart-degraded (F7)", async () => {
    const plot =
      `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${ser(0)}${AXES}</c:barChart>` +
      `<c:barChart><c:barDir val="col"/><c:grouping val="stacked"/>${ser(1)}${AXES}</c:barChart>${AXIS_PARTS}`;
    const { elements, codes } = await importChart(plot);
    expect(elements).toHaveLength(1);
    expect(codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it(
    "chart import: mutated combination charts never fail the import",
    { timeout: 120_000 },
    async () => {
      const marker = '<c:marker><c:symbol val="none"/></c:marker>';
      const axisPair = (cat: number, value: number, crosses: string, deleted: boolean) =>
        `<c:catAx><c:axId val="${cat}"/><c:delete val="${deleted ? 1 : 0}"/><c:axPos val="b"/><c:crossAx val="${value}"/></c:catAx>` +
        `<c:valAx><c:axId val="${value}"/><c:delete val="${deleted ? 1 : 0}"/><c:axPos val="l"/><c:crossAx val="${cat}"/><c:crosses val="${crosses}"/></c:valAx>`;
      const group = fc.record({
        kind: fc.constantFrom("barChart", "lineChart"),
        series: fc.integer({ min: 0, max: 3 }),
        axes: fc.constantFrom("1 2", "3 4", "5 6", "1 4", "9 9", ""),
        dir: fc.constantFrom("col", "bar"),
        grouping: fc.constantFrom("clustered", "stacked", "percentStacked", "standard"),
      });
      const arb = fc.record({
        groups: fc.array(group, { minLength: 1, maxLength: 4 }),
        crosses: fc.array(fc.constantFrom("autoZero", "max", "min"), {
          minLength: 3,
          maxLength: 3,
        }),
        deleted: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
        pairs: fc.integer({ min: 0, max: 3 }),
      });
      await fc.assert(
        fc.asyncProperty(arb, async (r) => {
          let next = 0;
          const plot =
            r.groups
              .map((g) => {
                const series = Array.from({ length: g.series }, () => {
                  const i = next++;
                  return ser(i, { props: g.kind === "lineChart" ? marker : "" });
                }).join("");
                const ids =
                  g.axes === ""
                    ? ""
                    : g.axes
                        .split(" ")
                        .map((a) => `<c:axId val="${a}"/>`)
                        .join("");
                const head =
                  g.kind === "barChart"
                    ? `<c:barDir val="${g.dir}"/><c:grouping val="${g.grouping}"/>`
                    : `<c:grouping val="${g.grouping}"/>`;
                return `<c:${g.kind}>${head}${series}${ids}</c:${g.kind}>`;
              })
              .join("") +
            [
              axisPair(1, 2, r.crosses[0]!, r.deleted[0]!),
              axisPair(3, 4, r.crosses[1]!, r.deleted[1]!),
              axisPair(5, 6, r.crosses[2]!, r.deleted[2]!),
            ]
              .slice(0, r.pairs)
              .join("");
          const result = await importPptx(
            buildPptx({
              slides: [{ tree: frame(), rels: [CHART_REL] }],
              parts: [{ name: CHART_PART, data: chartXml(plot), contentType: CONTENT_TYPE.chart }],
            }),
          );
          expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true);
          expect(result.diagnostics.some((d) => d.code === "import/internal-error")).toBe(false);
        }),
        { numRuns: 150 },
      );
    },
  );

  it("chart import: c:tickLblPos none hides value axes like c:delete (I127)", async () => {
    const primary = AXIS_PARTS.replace(
      '<c:axPos val="l"/><c:majorGridlines/>',
      '<c:axPos val="l"/><c:majorGridlines/><c:tickLblPos val="none"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>',
    );
    const one = await importChart(bar(ser(0), "", primary));
    expect(one.codes).toEqual([]);
    expect(one.elements[0]).toMatchObject({ valueAxis: false });
    const plot =
      bar(ser(0)) +
      `<c:lineChart><c:grouping val="standard"/>${ser(1, { props: '<c:marker><c:symbol val="none"/></c:marker>' })}${SECONDARY_AXES}</c:lineChart>` +
      SECONDARY_PARTS.replace('<c:axPos val="r"/>', '<c:axPos val="r"/><c:tickLblPos val="none"/>');
    const two = await importChart(plot);
    expect(two.codes).toEqual([]);
    expect(two.elements[0]).toMatchObject({ secondaryValueAxis: false });
  });

  it("chart import: a deleted or label-less category axis is categoryAxis false", async () => {
    for (const change of [
      '<c:delete val="1"/><c:axPos val="b"/>',
      '<c:delete val="0"/><c:axPos val="b"/><c:tickLblPos val="none"/>',
    ]) {
      const axes = AXIS_PARTS.replace('<c:delete val="0"/><c:axPos val="b"/>', change);
      const { elements, codes } = await importChart(bar(ser(0), "", axes));
      expect(codes).toEqual([]);
      expect(elements[0]).toMatchObject({ categoryAxis: false });
    }
  });

  it("chart import: c:min, c:max and c:majorUnit give the scale; min 0 of non-negative data is dropped", async () => {
    const scaled = AXIS_PARTS.replace(
      '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling>',
      '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/><c:max val="220"/><c:min val="0"/></c:scaling>',
    ).replace(
      '<c:crossAx val="1"/></c:valAx>',
      '<c:crossAx val="1"/><c:majorUnit val="55"/></c:valAx>',
    );
    const { elements, codes } = await importChart(bar(ser(0), "", scaled));
    expect(codes).toEqual([]);
    expect(elements[0]).toMatchObject({ valueScale: { max: 220, majorUnit: 55 } });
    const negative = await importChart(bar(ser(0, { values: [-1, 2, 3] }), "", scaled));
    expect(negative.elements[0]).toMatchObject({ valueScale: { min: 0, max: 220, majorUnit: 55 } });
    const broken = await importChart(
      bar(ser(0), "", scaled.replace('<c:max val="220"/>', '<c:max val="-5"/>')),
    );
    expect(broken.elements[0]).not.toHaveProperty("valueScale");
    expect(broken.codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it("chart import: c:dLblPos of the group or the series is the series' labelPosition", async () => {
    const labels = (pos: string) =>
      `<c:dLbls><c:dLblPos val="${pos}"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;
    const { elements, codes } = await importChart(
      bar(ser(0) + ser(1, { props: labels("ctr") }), labels("inEnd")),
    );
    expect(codes).toEqual([]);
    expect(elements[0]).toMatchObject({
      dataLabels: true,
      series: [
        { name: "S1", labelPosition: "inEnd" },
        { name: "S2", labelPosition: "ctr" },
      ],
    });
    // The default (outEnd for clustered bars) is not kept; a misfit position degrades.
    const plain = await importChart(bar(ser(0), labels("outEnd")));
    expect((plain.elements[0] as { series: object[] }).series[0]).not.toHaveProperty(
      "labelPosition",
    );
    const misfit = await importChart(bar(ser(0), labels("t")));
    expect(misfit.codes).toEqual([`import/chart-degraded ${AT}`]);
  });

  it("chart import: numeric formats and their equivalent spellings (I126)", async () => {
    const hiddenAxis = AXIS_PARTS.replace(
      '<c:delete val="0"/><c:axPos val="l"/>',
      '<c:delete val="1"/><c:axPos val="l"/>',
    );
    for (const [code, format] of [
      ["0", "0"],
      ["#0.0", "0.0"],
      ["[$-409]#,##0", "#,##0"],
      ["0.00;-0.00", "0.00"],
      ["#,##0.0", "#,##0.0"],
    ] as const) {
      const { elements, codes } = await importChart(
        bar(ser(0, { val: numCache([1, 2, 3], code) }), "", hiddenAxis),
      );
      expect(codes, code).toEqual([]);
      expect(elements[0], code).toMatchObject({ valueFormat: format });
    }
    // Labels in "0" over raw data: the labels decide (the user's 108.08 shown as 108).
    const labels =
      '<c:dLbls><c:numFmt formatCode="0" sourceLinked="0"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>';
    const user = await importChart(
      bar(ser(0, { values: [108.08, 119.4, 77.2] }), labels, hiddenAxis),
    );
    expect(user.codes).toEqual([]);
    expect(user.elements[0]).toMatchObject({ valueFormat: "0" });
  });
});
