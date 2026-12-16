import { describe, expect, it } from "vitest";
import { partText, partXml, readPackage } from "../../../test/support/pptx.ts";
import { createMemoryAssetStore } from "../../assets/memory_store.ts";
import { createDeck } from "../../create_deck.ts";
import { exportPptx } from "../../export/index.ts";
import { importPptx } from "../../import/index.ts";
import { writeZip } from "../../internal/zip/index.ts";
import { normalize } from "../../normalize.ts";
import {
  attr,
  child,
  children,
  parseXml,
  textContent,
  type XmlNode,
} from "../../internal/xml/index.ts";
import { CONTENT_TYPE, NS, RELATIONSHIP_TYPE } from "../../internal/ooxml/vocabulary.ts";
import type { Deck } from "../../schema/deck.ts";
import { AXIS_ID, BAR_DIR, BAR_GROUPING, FORMAT_CODE, LEGEND_POS } from "./export.ts";
import reference from "./fixtures/chart.deck.json" with { type: "json" };
import type { ChartElement } from "./schema.ts";

async function exported(deck: Deck): Promise<Map<string, Uint8Array>> {
  const result = await exportPptx(deck, createMemoryAssetStore());
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return readPackage(result.value);
}

const BASE: Omit<ChartElement, "id"> = {
  type: "chart",
  x: 10,
  y: 20,
  w: 400,
  h: 300,
  chart: "bar",
  categories: ["A", "B", "C"],
  series: [{ name: "S1", values: [1, 2, 3] }],
  textStyle: { font: "Arial", size: 12, color: "#595959" },
  colors: ["#112233"],
};

function oneChart(chart: Partial<ChartElement> = {}): Deck {
  const deck = createDeck();
  deck.slides.push({
    id: "s1",
    background: { color: "#FFFFFF" },
    elements: [{ id: "e1", ...BASE, ...chart } as ChartElement],
  });
  return deck;
}

/** The chart part of a one-chart deck, as text. */
async function chartPart(chart: Partial<ChartElement> = {}): Promise<string> {
  return partText(await exported(oneChart(chart)), "ppt/charts/chart1.xml");
}

const c = (node: XmlNode | undefined, local: string) =>
  node === undefined ? undefined : child(node, NS.c, local);

describe("chart: export (features/chart.md, Экспорт)", () => {
  it("chart: one part per chart, numbered in deck order, with content type and slide relationship", async () => {
    const parts = await exported(structuredClone(reference) as Deck);
    const number = (name: string) => Number(/(\d+)\.(?:xml|xlsx)$/.exec(name)?.[1]);
    const charts = [...parts.keys()]
      .filter((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name))
      .sort((a, b) => number(a) - number(b));
    expect(charts).toEqual(
      Array.from({ length: 13 }, (_, i) => i + 1).map((n) => `ppt/charts/chart${n}.xml`),
    );
    // No workbook, no relationships of the chart parts, no other new parts.
    // One workbook per chart with the same number, related from the chart part (I130).
    const workbooks = [...parts.keys()].filter((name) => name.startsWith("ppt/embeddings/"));
    expect(workbooks.sort((a, b) => number(a) - number(b))).toEqual(
      Array.from({ length: 13 }, (_, i) => `ppt/embeddings/Microsoft_Excel_Worksheet${i + 1}.xlsx`),
    );

    const types = partXml(parts, "[Content_Types].xml");
    for (const name of charts) {
      const override = children(types, NS.contentTypes, "Override").find(
        (o) => attr(o, "PartName") === `/${name}`,
      );
      expect(override && attr(override, "ContentType"), name).toBe(CONTENT_TYPE.chart);
      const parsed = parseXml(parts.get(name) ?? new Uint8Array(), { part: name });
      expect(parsed.ok && parsed.diagnostics, name).toEqual([]);
      expect(
        partText(parts, name).startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'),
      ).toBe(true);
    }

    // Slide 2 holds charts 2–4, in element order, after the layout relationship.
    const rels = children(
      partXml(parts, "ppt/slides/_rels/slide2.xml.rels"),
      NS.relationships,
      "Relationship",
    ).map((r) => [attr(r, "Id"), attr(r, "Type"), attr(r, "Target")]);
    expect(rels.slice(1)).toEqual([
      ["rId2", RELATIONSHIP_TYPE.chart, "../charts/chart2.xml"],
      ["rId3", RELATIONSHIP_TYPE.chart, "../charts/chart3.xml"],
      ["rId4", RELATIONSHIP_TYPE.chart, "../charts/chart4.xml"],
    ]);
  });

  it("chart: the graphic frame: id, name, p:xfrm in EMU, a reference to the chart part", async () => {
    const xml = partText(await exported(oneChart()), "ppt/slides/slide1.xml");
    expect(xml.slice(xml.indexOf("<p:graphicFrame"), xml.indexOf("</p:spTree>"))).toBe(
      '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="lilydeck:e1"/>' +
        '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
        '<p:xfrm><a:off x="127000" y="254000"/><a:ext cx="5080000" cy="3810000"/></p:xfrm>' +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
        '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/>' +
        "</a:graphicData></a:graphic></p:graphicFrame>",
    );
  });

  it("chart: enumerations go through lookup tables with the spec values", () => {
    expect(LEGEND_POS).toEqual({ top: "t", bottom: "b", left: "l", right: "r" });
    expect(BAR_DIR).toEqual({ vertical: "col", horizontal: "bar" });
    expect(BAR_GROUPING).toEqual({
      clustered: "clustered",
      stacked: "stacked",
      percentStacked: "percentStacked",
    });
    expect(FORMAT_CODE).toEqual({
      "0": "0",
      "0.0": "0.0",
      "0.00": "0.00",
      "#,##0": "#,##0",
      "#,##0.0": "#,##0.0",
      "#,##0.00": "#,##0.00",
      "0%": "0%",
      "0.0%": "0.0%",
      "0.00%": "0.00%",
    });
  });

  it("chart: bar: barDir, grouping, gapWidth 150 always, overlap 100 only when stacked", async () => {
    const clustered = await chartPart();
    expect(clustered).toContain(
      '<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>',
    );
    expect(clustered).toContain('<c:gapWidth val="150"/><c:axId');
    expect(clustered).not.toContain("c:overlap");
    const stacked = await chartPart({ direction: "horizontal", grouping: "stacked" });
    expect(stacked).toContain('<c:barDir val="bar"/><c:grouping val="stacked"/>');
    expect(stacked).toContain('<c:gapWidth val="150"/><c:overlap val="100"/><c:axId');
    // Horizontal bars: categories on the left, values at the bottom.
    expect(stacked).toMatch(
      /<c:catAx>.*<c:axPos val="l"\/>.*<\/c:catAx><c:valAx>.*<c:axPos val="b"\/>/,
    );
  });

  it("chart: value axis starts at 0 when all values are non-negative, else no bounds", async () => {
    expect(await chartPart()).toContain(
      '<c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling>',
    );
    const negative = await chartPart({ series: [{ name: "S1", values: [1, -2, 3] }] });
    expect(negative).toContain(
      '<c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling>',
    );
    expect(negative).not.toContain("<c:max ");
    expect(negative).not.toContain("<c:min ");
  });

  it("chart: line: standard grouping, no markers, no smoothing, line color", async () => {
    const xml = await chartPart({ chart: "line" });
    expect(xml).toContain('<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>');
    expect(xml).toContain(
      '<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="112233"/></a:solidFill><a:round/></a:ln></c:spPr>' +
        '<c:marker><c:symbol val="none"/></c:marker><c:cat>',
    );
    expect(xml).toContain('</c:val><c:smooth val="0"/></c:ser>');
  });

  it("chart: pie: varyColors 1, firstSliceAng 0, a c:dPt per category, no axes", async () => {
    const xml = await chartPart({
      chart: "pie",
      colors: ["#AA0000", "#00BB00", "#0000CC"],
    });
    expect(xml).toContain('<c:pieChart><c:varyColors val="1"/><c:ser>');
    expect(xml).toContain('<c:firstSliceAng val="0"/></c:pieChart>');
    const dPt = [...xml.matchAll(/<c:dPt><c:idx val="(\d)"\/>.*?<a:srgbClr val="(\w+)"\/>/g)].map(
      (m) => [m[1], m[2]],
    );
    expect(dPt).toEqual([
      ["0", "AA0000"],
      ["1", "00BB00"],
      ["2", "0000CC"],
    ]);
    expect(xml).not.toContain("c:catAx");
    expect(xml).not.toContain("c:valAx");
  });

  it("chart: series name, categories and values reference the workbook sheet, with caches", async () => {
    const xml = await chartPart({
      categories: ["x & y", "<b>", "c"],
      series: [{ name: 'S "1"', values: [0.1, null, 1 / 3] }],
    });
    expect(xml).toContain(
      '<c:tx><c:strRef><c:f>Sheet1!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>S &quot;1&quot;</c:v></c:pt></c:strCache></c:strRef></c:tx>',
    );
    expect(xml).toContain(
      '<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$4</c:f><c:strCache><c:ptCount val="3"/><c:pt idx="0"><c:v>x &amp; y</c:v></c:pt>' +
        '<c:pt idx="1"><c:v>&lt;b&gt;</c:v></c:pt><c:pt idx="2"><c:v>c</c:v></c:pt></c:strCache></c:strRef></c:cat>',
    );
    // A gap has no point; numbers are written as String(value).
    expect(xml).toContain(
      '<c:val><c:numRef><c:f>Sheet1!$B$2:$B$4</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="3"/>' +
        '<c:pt idx="0"><c:v>0.1</c:v></c:pt><c:pt idx="2"><c:v>0.3333333333333333</c:v></c:pt></c:numCache></c:numRef></c:val>',
    );
    expect(xml).toContain('<c:dispBlanksAs val="gap"/>');
  });

  it("chart: title with its own text properties at size × 1.4; without title autoTitleDeleted", async () => {
    const titled = await chartPart({
      title: "Sales",
      textStyle: { font: "Georgia", size: 10, color: "#123456" },
    });
    expect(titled).toContain("<c:title><c:tx><c:rich>");
    expect(titled).toContain(
      '<a:rPr lang="en-US" sz="1400" b="0"><a:solidFill><a:srgbClr val="123456"/>',
    );
    expect(titled).toContain("<a:t>Sales</a:t>");
    expect(titled).toMatch(/<c:overlay val="0"\/><c:txPr>.*?<a:defRPr sz="1400"/);
    expect(titled).toContain('<c:autoTitleDeleted val="0"/>');
    const untitled = await chartPart();
    expect(untitled).not.toContain("<c:title>");
    expect(untitled).toContain('<c:chart><c:autoTitleDeleted val="1"/><c:plotArea>');
  });

  it("chart: chart text style in c:chartSpace/c:txPr", async () => {
    const xml = await chartPart({ textStyle: { font: "Verdana", size: 10.5, color: "#ABCDEF" } });
    expect(xml).toMatch(
      /<\/c:chart><c:txPr><a:bodyPr\/><a:lstStyle\/><a:p><a:pPr><a:defRPr sz="1050" b="0"><a:solidFill><a:srgbClr val="ABCDEF"\/><\/a:solidFill><a:latin typeface="Verdana"\/><a:ea typeface="Verdana"\/><a:cs typeface="Verdana"\/><\/a:defRPr><\/a:pPr><a:endParaRPr lang="en-US"\/><\/a:p><\/c:txPr><c:externalData r:id="rId1"><c:autoUpdate val="0"\/><\/c:externalData><\/c:chartSpace>$/,
    );
  });

  it("chart: legend position; without legend no c:legend", async () => {
    for (const [legend, pos] of Object.entries(LEGEND_POS)) {
      expect(await chartPart({ legend: legend as ChartElement["legend"] & string })).toContain(
        `<c:legend><c:legendPos val="${pos}"/><c:overlay val="0"/></c:legend>`,
      );
    }
    expect(await chartPart()).not.toContain("c:legend");
  });

  it("chart: data labels as c:dLbls/c:showVal", async () => {
    expect(await chartPart({ dataLabels: true })).toContain('<c:showVal val="1"/>');
    expect(await chartPart()).toContain('<c:showVal val="0"/>');
  });

  it("chart: axis titles on c:catAx and c:valAx", async () => {
    const xml = await chartPart({ categoryAxisTitle: "Cat", valueAxisTitle: "Val" });
    const root = parseXml(new TextEncoder().encode(xml));
    if (!root.ok) throw new Error("not well-formed");
    const plotArea = c(c(root.value, "chart"), "plotArea");
    const titleOf = (axis: string) => partTitle(c(c(plotArea, axis), "title"));
    expect(titleOf("catAx")).toBe("Cat");
    expect(titleOf("valAx")).toBe("Val");
  });

  it("chart: two exports of the same deck are byte-equal", async () => {
    const a = await exportPptx(structuredClone(reference) as Deck, createMemoryAssetStore());
    const b = await exportPptx(structuredClone(reference) as Deck, createMemoryAssetStore());
    expect(a.ok && b.ok && a.value).toEqual(b.ok && b.value);
  });
});

describe("chart: export of combinations, axes and formats (features/chart.md, Экспорт)", () => {
  const combo: Partial<ChartElement> = {
    categories: ["A", "B", "C"],
    series: [
      { name: "Plan", values: [1, 2, 3] },
      {
        name: "Delta",
        values: [0.1, -0.2, 0.3],
        kind: "line",
        axis: "secondary",
        showLine: false,
        dataLabels: true,
      },
      { name: "Trend", values: [2, 2, 2], kind: "line" },
    ],
    colors: ["#112233", "#445566", "#778899"],
    secondaryValueFormat: "0%",
    secondaryAxisTitle: "Share",
  };

  it("chart: bars, primary lines and secondary lines are three groups; idx and order run across them", async () => {
    const xml = await chartPart(combo);
    const groups = [...xml.matchAll(/<c:(barChart|lineChart)>.*?<\/c:\1>/g)].map((m) => [
      m[1],
      [...m[0].matchAll(/<c:ser><c:idx val="(\d)"\/><c:order val="(\d)"\/>/g)].map(
        (x) => `${x[1]}${x[2]}`,
      ),
      [...m[0].matchAll(/<c:axId val="(\d+)"\/>/g)].map((x) => Number(x[1])),
    ]);
    expect(groups).toEqual([
      ["barChart", ["00"], [AXIS_ID.primary.category, AXIS_ID.primary.value]],
      ["lineChart", ["22"], [AXIS_ID.primary.category, AXIS_ID.primary.value]],
      ["lineChart", ["11"], [AXIS_ID.secondary.category, AXIS_ID.secondary.value]],
    ]);
  });

  it("chart: the secondary axes: hidden category axis, value axis on the right crossing at max", async () => {
    const xml = await chartPart(combo);
    expect(xml).toContain(
      `<c:catAx><c:axId val="${AXIS_ID.secondary.category}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="b"/>`,
    );
    const secondary = xml.slice(xml.indexOf(`<c:valAx><c:axId val="${AXIS_ID.secondary.value}"/>`));
    expect(secondary).toMatch(/^<c:valAx>.*?<c:delete val="0"\/><c:axPos val="r"\/>/);
    expect(secondary).toMatch(/<a:t>Share<\/a:t>.*<c:numFmt formatCode="0%" sourceLinked="0"\/>/);
    expect(secondary).toMatch(/<c:crossAx val="333333333"\/><c:crosses val="max"\/>/);
    // No gridlines on the secondary axis; its own c:min (Delta has a negative value).
    expect(secondary.slice(0, secondary.indexOf("</c:valAx>"))).not.toContain("c:majorGridlines");
    expect(secondary.slice(0, secondary.indexOf("</c:valAx>"))).not.toContain("<c:min ");
  });

  it("chart: an invisible line keeps its color in the series fill; own labels and formats", async () => {
    const xml = await chartPart(combo);
    const delta = xml.slice(xml.indexOf("<c:v>Delta</c:v>"));
    expect(delta).toMatch(
      /^<c:v>Delta<\/c:v><\/c:pt><\/c:strCache><\/c:strRef><\/c:tx><c:spPr><a:solidFill><a:srgbClr val="445566"\/><\/a:solidFill><a:ln w="28575" cap="rnd"><a:noFill\/><a:round\/><\/a:ln><\/c:spPr>/,
    );
    expect(delta).toMatch(
      /<c:marker><c:symbol val="none"\/><\/c:marker><c:dLbls><c:numFmt formatCode="0%" sourceLinked="0"\/><c:showLegendKey val="0"\/><c:showVal val="1"\/>/,
    );
    expect(delta).toMatch(
      /<c:f>Sheet1!\$C\$2:\$C\$4<\/c:f><c:numCache><c:formatCode>0%<\/c:formatCode>/,
    );
    const trend = xml.slice(xml.indexOf("<c:v>Trend</c:v>"));
    expect(trend).toMatch(/<a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="778899"\/>/);
    expect(trend).toMatch(
      /<c:f>Sheet1!\$D\$2:\$D\$4<\/c:f><c:numCache><c:formatCode>General<\/c:formatCode>/,
    );
  });

  it("chart: valueAxis false deletes the value axis; gridlines false omits c:majorGridlines", async () => {
    const shown = await chartPart();
    expect(shown).toMatch(
      /<c:valAx><c:axId val="222222222"\/>.*?<c:delete val="0"\/><c:axPos val="l"\/><c:majorGridlines\/>/,
    );
    const hidden = await chartPart({ valueAxis: false, gridlines: false });
    expect(hidden).toMatch(
      /<c:valAx><c:axId val="222222222"\/>.*?<c:delete val="1"\/><c:axPos val="l"\/><c:numFmt/,
    );
    expect(hidden).not.toContain("c:majorGridlines");
  });

  it("chart: gapWidth and overlap; 100% stacking writes percentStacked, overlap 100 and a 0% axis", async () => {
    const spaced = await chartPart({ gapWidth: 50, overlap: -27 });
    expect(spaced).toContain('<c:gapWidth val="50"/><c:overlap val="-27"/><c:axId');
    const percent = await chartPart({ grouping: "percentStacked", valueFormat: "0.0%" });
    expect(percent).toContain('<c:grouping val="percentStacked"/>');
    expect(percent).toContain('<c:gapWidth val="150"/><c:overlap val="100"/>');
    expect(percent).toContain('<c:numFmt formatCode="0%" sourceLinked="0"/><c:majorTickMark');
    expect(percent).toContain("<c:formatCode>0.0%</c:formatCode>");
    expect(percent).toContain('<c:dLbls><c:numFmt formatCode="0.0%" sourceLinked="0"/>');
  });

  it("chart: manual scale, hidden category axis, label positions and numeric formats", async () => {
    const xml = await chartPart({
      categoryAxis: false,
      valueScale: { max: 220, majorUnit: 55 },
      valueFormat: "#,##0.0",
      dataLabels: true,
      series: [{ name: "S1", values: [1, 2, 3], labelPosition: "inEnd" }],
    });
    expect(xml).toMatch(/<c:catAx><c:axId val="111111111"\/>.*?<c:delete val="1"\/>/);
    expect(xml).toContain(
      '<c:scaling><c:orientation val="minMax"/><c:max val="220"/><c:min val="0"/></c:scaling>',
    );
    expect(xml).toContain('<c:crossBetween val="between"/><c:majorUnit val="55"/></c:valAx>');
    expect(xml).toContain("<c:formatCode>#,##0.0</c:formatCode>");
    expect(xml).toMatch(
      /<c:invertIfNegative val="0"\/><c:dLbls><c:numFmt formatCode="#,##0.0" sourceLinked="0"\/><c:dLblPos val="inEnd"\/><c:showLegendKey val="0"\/><c:showVal val="1"\/>/,
    );
    const negative = await chartPart({
      series: [{ name: "S1", values: [1, -2, 3] }],
      valueScale: { min: -10 },
    });
    expect(negative).toContain('<c:orientation val="minMax"/><c:min val="-10"/></c:scaling>');
  });

  it("chart: a line chart with a secondary axis has two line groups", async () => {
    const xml = await chartPart({
      chart: "line",
      series: [
        { name: "A", values: [1, 2, 3] },
        { name: "B", values: [100, 200, 300], axis: "secondary" },
      ],
      colors: ["#112233", "#445566"],
    });
    expect(xml.match(/<c:lineChart>/g)).toHaveLength(2);
    expect(xml).not.toContain("c:barChart");
  });
});

describe("chart: the embedded workbook (decisions.md I130)", () => {
  it("chart: the chart part relates its workbook; c:externalData resolves; content type", async () => {
    const parts = await exported(oneChart({ series: [{ name: "S1", values: [1, null, 3] }] }));
    const rels = children(
      partXml(parts, "ppt/charts/_rels/chart1.xml.rels"),
      NS.relationships,
      "Relationship",
    ).map((r) => [attr(r, "Id"), attr(r, "Type"), attr(r, "Target")]);
    expect(rels).toEqual([
      ["rId1", RELATIONSHIP_TYPE.package, "../embeddings/Microsoft_Excel_Worksheet1.xlsx"],
    ]);
    const external = c(partXml(parts, "ppt/charts/chart1.xml"), "externalData");
    expect(external && attr(external, "id", NS.r)).toBe("rId1");
    const types = partXml(parts, "[Content_Types].xml");
    const override = children(types, NS.contentTypes, "Override").find(
      (o) => attr(o, "PartName") === "/ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx",
    );
    expect(override && attr(override, "ContentType")).toBe(CONTENT_TYPE.spreadsheet);
  });

  it("chart: the workbook holds names, categories and values; a gap is an empty cell", async () => {
    const parts = await exported(
      oneChart({
        categories: ["A", "B", "C"],
        series: [
          { name: "Plan", values: [1, 2, 3] },
          { name: "Delta", values: [0.5, null, -1], kind: "line", axis: "secondary" },
        ],
        colors: ["#112233", "#445566"],
      }),
    );
    const book = await readPackage(parts.get("ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx")!);
    const sheet = partText(book, "xl/worksheets/sheet1.xml");
    const cells = [
      ...sheet.matchAll(
        /<c r="([A-Z]+\d+)"[^>]*>(?:<is><t[^>]*>([^<]*)<\/t><\/is>|<v>([^<]*)<\/v>)<\/c>/g,
      ),
    ].map((m) => `${m[1]}=${m[2] ?? m[3]}`);
    expect(cells).toEqual([
      "B1=Plan",
      "C1=Delta",
      "A2=A",
      "B2=1",
      "C2=0.5",
      "A3=B",
      "B3=2",
      "A4=C",
      "B4=3",
      "C4=-1",
    ]);
    // The chart refers to the same cells: the line series is column C across groups.
    const xml = partText(parts, "ppt/charts/chart1.xml");
    expect(xml).toContain("<c:f>Sheet1!$C$1</c:f>");
    expect(xml).toContain("<c:f>Sheet1!$C$2:$C$4</c:f>");
  });

  it("chart: import never reads the workbook: a corrupt one changes nothing", async () => {
    const d = structuredClone(reference) as Deck;
    const result = await exportPptx(d, createMemoryAssetStore());
    if (!result.ok) throw new Error("export failed");
    const parts = await readPackage(result.value);
    const garbage = new TextEncoder().encode("<!DOCTYPE x> not a workbook");
    const bytes = writeZip(
      [...parts].map(([name, data]) => ({
        name,
        data: name.startsWith("ppt/embeddings/") ? garbage : data,
        compress: true,
      })),
    );
    const imported = await importPptx(bytes);
    if (!imported.ok) throw new Error(JSON.stringify(imported.diagnostics));
    expect(imported.diagnostics).toEqual([]);
    expect(normalize(imported.value.deck)).toEqual(d);
  });
});

/** Text of the first run of a `c:title`. */
function partTitle(title: XmlNode | undefined): string | undefined {
  const rich = c(c(title, "tx"), "rich");
  const p = rich === undefined ? undefined : child(rich, NS.a, "p");
  const r = p === undefined ? undefined : child(p, NS.a, "r");
  const t = r === undefined ? undefined : child(r, NS.a, "t");
  return t === undefined ? undefined : textContent(t);
}
