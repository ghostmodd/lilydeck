/**
 * `chart` exporter (features/chart.md, "Экспорт"): a `p:graphicFrame` that references its
 * own part `ppt/charts/chart<N>.xml`, numbered in deck order. Data are references into a
 * minimal embedded workbook with caches; without the workbook Apple apps draw nothing
 * (decisions.md S2, V7, I130). Bar and line series
 * of a combination chart share one plot area: a `c:barChart`, then a `c:lineChart` per
 * value axis (decisions.md I116).
 */
import {
  CONTENT_TYPE,
  GRAPHIC_DATA,
  NS,
  RELATIONSHIP_TYPE,
} from "../../internal/ooxml/vocabulary.ts";
import { el, text, type XmlContent, type XmlFragment } from "../../internal/xml/index.ts";
import {
  objectName,
  sheetRange,
  solidFill,
  workbook,
  type SheetCell,
  type ExportContext,
  type FeatureExporter,
  type Units,
} from "../../export/contract.ts";
import {
  BAR_SPACING,
  CHART_TEXT,
  allNonNegative,
  isLineSeries,
  type ChartElement,
  type ChartSeries,
  type ChartTextStyle,
  type LabelPosition,
  type LegendPosition,
  type NumberFormat,
} from "./schema.ts";

/** `c:legendPos/@val` by legend position. */
export const LEGEND_POS = {
  top: "t",
  bottom: "b",
  left: "l",
  right: "r",
} as const satisfies Record<LegendPosition, string>;
/** `c:barDir/@val` by direction. */
export const BAR_DIR = { vertical: "col", horizontal: "bar" } as const;
/** `c:grouping/@val` of a bar chart by grouping. */
export const BAR_GROUPING = {
  clustered: "clustered",
  stacked: "stacked",
  percentStacked: "percentStacked",
} as const;
/** `c:formatCode` and `c:numFmt/@formatCode` by number format; absence is `General`. */
export const FORMAT_CODE = {
  "0": "0",
  "0.0": "0.0",
  "0.00": "0.00",
  "#,##0": "#,##0",
  "#,##0.0": "#,##0.0",
  "#,##0.00": "#,##0.00",
  "0%": "0%",
  "0.0%": "0.0%",
  "0.00%": "0.00%",
} as const satisfies Record<NumberFormat, string>;

/** Line width of a line series, pt. The render uses the same width. */
export const LINE_WIDTH = 2.25;
/** `c:axId` of the category and value axes, primary and secondary. */
export const AXIS_ID = {
  primary: { category: 111_111_111, value: 222_222_222 },
  secondary: { category: 333_333_333, value: 444_444_444 },
} as const;

type AxisName = keyof typeof AXIS_ID;

const val = (value: string | number) => ({ val: value });
const flag = (name: FlagName, on: boolean) => el(name, val(on ? 1 : 0));
type FlagName =
  | "c:roundedCorners"
  | "c:autoTitleDeleted"
  | "c:varyColors"
  | "c:overlay"
  | "c:delete"
  | "c:plotVisOnly"
  | "c:invertIfNegative"
  | "c:smooth"
  | "c:showLegendKey"
  | "c:showVal"
  | "c:showCatName"
  | "c:showSerName"
  | "c:showPercent"
  | "c:showBubbleSize"
  | "c:bubble3D"
  | "c:auto"
  | "c:noMultiLvlLbl";

const formatCode = (format: NumberFormat | undefined) =>
  format === undefined ? "General" : FORMAT_CODE[format];

/** The value axis a series belongs to. */
const axisOf = (element: ChartElement, s: ChartSeries): AxisName =>
  isLineSeries(element.chart, s) && s.axis === "secondary" ? "secondary" : "primary";

/** Number format of an axis' series and labels. */
const formatOf = (element: ChartElement, axis: AxisName) =>
  axis === "primary" ? element.valueFormat : element.secondaryValueFormat;

/** `a:defRPr` (or `a:rPr`) of the chart text style at `size`. */
function runProperties(
  name: "a:defRPr" | "a:rPr",
  style: ChartTextStyle,
  size: number,
  units: Units,
): XmlFragment {
  return el(name, { lang: name === "a:rPr" ? "en-US" : undefined, sz: size, b: 0 }, [
    solidFill(style.color, 1, units),
    el("a:latin", { typeface: style.font }),
    el("a:ea", { typeface: style.font }),
    el("a:cs", { typeface: style.font }),
  ]);
}

/** `c:txPr`: text properties of a chart part at `size` (hundredths of a point). */
function textProperties(style: ChartTextStyle, size: number, units: Units): XmlFragment {
  return el("c:txPr", {}, [
    el("a:bodyPr"),
    el("a:lstStyle"),
    el("a:p", {}, [
      el("a:pPr", {}, [runProperties("a:defRPr", style, size, units)]),
      el("a:endParaRPr", { lang: "en-US" }),
    ]),
  ]);
}

/** `c:title` with explicit text; `scale` multiplies the chart text size. */
function title(value: string, style: ChartTextStyle, scale: number, units: Units): XmlFragment {
  const size = units.ptToCentipoints(style.size * scale);
  return el("c:title", {}, [
    el("c:tx", {}, [
      el("c:rich", {}, [
        el("a:bodyPr"),
        el("a:lstStyle"),
        el("a:p", {}, [
          el("a:pPr", {}, [runProperties("a:defRPr", style, size, units)]),
          el("a:r", {}, [runProperties("a:rPr", style, size, units), el("a:t", {}, [text(value)])]),
        ]),
      ]),
    ]),
    flag("c:overlay", false),
    textProperties(style, size, units),
  ]);
}

/** `c:strLit` of the categories. */
function categories(values: readonly string[]): XmlFragment {
  return el("c:cat", {}, [
    el("c:strRef", {}, [
      el("c:f", {}, [text(sheetRange(0, 2, values.length + 1))]),
      el("c:strCache", {}, [
        el("c:ptCount", val(values.length)),
        ...values.map((v, idx) => el("c:pt", { idx }, [el("c:v", {}, [text(v)])])),
      ]),
    ]),
  ]);
}

/** `c:tx` of the series in sheet column `column`: a reference to its name cell, cached. */
function seriesName(name: string, column: number): XmlFragment {
  return el("c:tx", {}, [
    el("c:strRef", {}, [
      el("c:f", {}, [text(sheetRange(column, 1))]),
      el("c:strCache", {}, [
        el("c:ptCount", val(1)),
        el("c:pt", { idx: 0 }, [el("c:v", {}, [text(name)])]),
      ]),
    ]),
  ]);
}

/**
 * `c:numRef` of one series to its sheet column, with the cache in the format of its axis: a
 * gap has no point, a number is written in its shortest form that parses back to the same
 * value (`String(value)`), as in the workbook.
 */
function values(
  series: readonly (number | null)[],
  format: NumberFormat | undefined,
  column: number,
): XmlFragment {
  return el("c:val", {}, [
    el("c:numRef", {}, [
      el("c:f", {}, [text(sheetRange(column, 2, series.length + 1))]),
      el("c:numCache", {}, [
        el("c:formatCode", {}, [text(formatCode(format))]),
        el("c:ptCount", val(series.length)),
        ...series.map(
          (v, idx) => v !== null && el("c:pt", { idx }, [el("c:v", {}, [text(String(v))])]),
        ),
      ]),
    ]),
  ]);
}

/**
 * The rows of the chart's workbook (I130): A1 empty, series names from B1, categories from
 * A2, each series' values in its column; a gap is an empty cell.
 */
function sheetRows(element: ChartElement): SheetCell[][] {
  return [
    [null, ...element.series.map((s) => s.name)],
    ...element.categories.map((c, j) => [c, ...element.series.map((s) => s.values[j] ?? null)]),
  ];
}

const noLine = () => el("a:ln", {}, [el("a:noFill")]);

/** `c:dLblPos/@val` by label position: the same names (I129). */
export const LABEL_POS = {
  outEnd: "outEnd",
  inEnd: "inEnd",
  ctr: "ctr",
  inBase: "inBase",
  t: "t",
  b: "b",
  l: "l",
  r: "r",
  bestFit: "bestFit",
} as const satisfies Record<LabelPosition, string>;

/** `c:dLbls`: value labels on or off, in `format` and at `position` when they are set. */
function dataLabels(
  on: boolean,
  format: NumberFormat | undefined,
  position?: LabelPosition,
): XmlFragment {
  return el("c:dLbls", {}, [
    format !== undefined && el("c:numFmt", { formatCode: FORMAT_CODE[format], sourceLinked: 0 }),
    position !== undefined && el("c:dLblPos", val(LABEL_POS[position])),
    flag("c:showLegendKey", false),
    flag("c:showVal", on),
    flag("c:showCatName", false),
    flag("c:showSerName", false),
    flag("c:showPercent", false),
    flag("c:showBubbleSize", false),
  ]);
}

/** One `c:ser`; `index` is its place in `series`, used for `c:idx` and `c:order`. */
function series(element: ChartElement, index: number, context: ExportContext): XmlFragment {
  const s = element.series[index] as ChartSeries;
  const { units } = context;
  const color = element.colors[index] ?? "#000000";
  const format = formatOf(element, axisOf(element, s));
  // Own labels when they differ from the chart's or have a position.
  const ownLabels =
    (s.dataLabels !== undefined || s.labelPosition !== undefined) &&
    dataLabels(s.dataLabels ?? element.dataLabels === true, format, s.labelPosition);
  let formatting: XmlContent[];
  let after: XmlContent[] = [];
  if (element.chart === "pie") {
    formatting = [
      ...element.categories.map((_, idx) =>
        el("c:dPt", {}, [
          el("c:idx", val(idx)),
          flag("c:bubble3D", false),
          el("c:spPr", {}, [solidFill(element.colors[idx] ?? "#000000", 1, units), noLine()]),
        ]),
      ),
      ownLabels,
    ];
  } else if (isLineSeries(element.chart, s)) {
    const visible = s.showLine !== false;
    formatting = [
      // An invisible line keeps its color in the series fill, which a line ignores.
      el("c:spPr", {}, [
        !visible && solidFill(color, 1, units),
        el("a:ln", { w: units.ptToEmu(LINE_WIDTH), cap: "rnd" }, [
          visible ? solidFill(color, 1, units) : el("a:noFill"),
          el("a:round"),
        ]),
      ]),
      el("c:marker", {}, [el("c:symbol", val("none"))]),
      ownLabels,
    ];
    after = [flag("c:smooth", false)];
  } else {
    formatting = [
      el("c:spPr", {}, [solidFill(color, 1, units), noLine()]),
      flag("c:invertIfNegative", false),
      ownLabels,
    ];
  }
  return el("c:ser", {}, [
    el("c:idx", val(index)),
    el("c:order", val(index)),
    seriesName(s.name, index + 1),
    ...formatting,
    categories(element.categories),
    values(s.values, format, index + 1),
    ...after,
  ]);
}

/** Indices of the series that match `test`, in series order. */
const pick = (element: ChartElement, test: (s: ChartSeries) => boolean) =>
  element.series.flatMap((s, i) => (test(s) ? [i] : []));

/** Category and value axes of one axis pair; the secondary pair hides its category axis. */
function axes(element: ChartElement, axis: AxisName, units: Units): XmlFragment[] {
  const horizontal = element.chart === "bar" && element.direction === "horizontal";
  const ids = AXIS_ID[axis];
  const primary = axis === "primary";
  const style = element.textStyle;
  const axisTitle = (value: string | undefined) =>
    value !== undefined && title(value, style, 1, units);
  const own = element.series.filter((s) => axisOf(element, s) === axis);
  const format = primary && element.grouping === "percentStacked" ? "0%" : formatOf(element, axis);
  const visible = primary ? element.valueAxis !== false : element.secondaryValueAxis !== false;
  const scale = primary ? element.valueScale : element.secondaryScale;
  const ticks = [
    el("c:majorTickMark", val("out")),
    el("c:minorTickMark", val("none")),
    el("c:tickLblPos", val("nextTo")),
  ];
  return [
    el("c:catAx", {}, [
      el("c:axId", val(ids.category)),
      el("c:scaling", {}, [el("c:orientation", val("minMax"))]),
      flag("c:delete", !primary || element.categoryAxis === false),
      el("c:axPos", val(horizontal ? "l" : "b")),
      primary && axisTitle(element.categoryAxisTitle),
      ...ticks,
      el("c:crossAx", val(ids.value)),
      el("c:crosses", val("autoZero")),
      flag("c:auto", true),
      el("c:lblAlgn", val("ctr")),
      el("c:lblOffset", val(100)),
      flag("c:noMultiLvlLbl", false),
    ]),
    el("c:valAx", {}, [
      el("c:axId", val(ids.value)),
      el("c:scaling", {}, [
        el("c:orientation", val("minMax")),
        scale?.max !== undefined && el("c:max", val(scale.max)),
        scale?.min !== undefined
          ? el("c:min", val(scale.min))
          : allNonNegative(own) && el("c:min", val(0)),
      ]),
      flag("c:delete", !visible),
      el("c:axPos", val(horizontal ? "b" : primary ? "l" : "r")),
      primary && element.gridlines !== false && el("c:majorGridlines"),
      axisTitle(primary ? element.valueAxisTitle : element.secondaryAxisTitle),
      el("c:numFmt", { formatCode: formatCode(format), sourceLinked: 0 }),
      ...ticks,
      el("c:crossAx", val(ids.category)),
      el("c:crosses", val(primary ? "autoZero" : "max")),
      el("c:crossBetween", val("between")),
      scale?.majorUnit !== undefined && el("c:majorUnit", val(scale.majorUnit)),
    ]),
  ];
}

/** Bar series group: always on the primary axes. */
function barGroup(element: ChartElement, indices: number[], context: ExportContext): XmlFragment {
  const grouping = element.grouping ?? "clustered";
  const overlap = grouping === "clustered" ? (element.overlap ?? BAR_SPACING.overlap.default) : 100;
  const ids = AXIS_ID.primary;
  return el("c:barChart", {}, [
    el("c:barDir", val(BAR_DIR[element.direction ?? "vertical"])),
    el("c:grouping", val(BAR_GROUPING[grouping])),
    flag("c:varyColors", false),
    ...indices.map((i) => series(element, i, context)),
    dataLabels(element.dataLabels === true, element.valueFormat),
    el("c:gapWidth", val(element.gapWidth ?? BAR_SPACING.gapWidth.default)),
    overlap !== 0 && el("c:overlap", val(overlap)),
    el("c:axId", val(ids.category)),
    el("c:axId", val(ids.value)),
  ]);
}

/** Line series group of one axis pair. */
function lineGroup(
  element: ChartElement,
  indices: number[],
  axis: AxisName,
  context: ExportContext,
): XmlFragment {
  const ids = AXIS_ID[axis];
  return el("c:lineChart", {}, [
    el("c:grouping", val("standard")),
    flag("c:varyColors", false),
    ...indices.map((i) => series(element, i, context)),
    dataLabels(element.dataLabels === true, formatOf(element, axis)),
    el("c:axId", val(ids.category)),
    el("c:axId", val(ids.value)),
  ]);
}

/** Chart groups and axes of the plot area. */
function plot(element: ChartElement, context: ExportContext): XmlContent[] {
  if (element.chart === "pie") {
    return [
      el("c:pieChart", {}, [
        flag("c:varyColors", true),
        series(element, 0, context),
        dataLabels(element.dataLabels === true, element.valueFormat),
        el("c:firstSliceAng", val(0)),
      ]),
    ];
  }
  const line = (s: ChartSeries) => isLineSeries(element.chart, s);
  const bars = pick(element, (s) => !line(s));
  const primaryLines = pick(element, (s) => line(s) && s.axis !== "secondary");
  const secondaryLines = pick(element, (s) => line(s) && s.axis === "secondary");
  const { units } = context;
  return [
    bars.length > 0 && barGroup(element, bars, context),
    primaryLines.length > 0 && lineGroup(element, primaryLines, "primary", context),
    secondaryLines.length > 0 && lineGroup(element, secondaryLines, "secondary", context),
    ...axes(element, "primary", units),
    ...(secondaryLines.length > 0 ? axes(element, "secondary", units) : []),
  ];
}

/**
 * The chart part: `c:chartSpace` with the chart, the chart text style and the reference to
 * its workbook (`workbookId`, a relationship of the chart part).
 */
function chartSpace(
  element: ChartElement,
  context: ExportContext,
  workbookId: string,
): XmlFragment {
  const { units } = context;
  const style = element.textStyle;
  return el("c:chartSpace", { "xmlns:c": NS.c, "xmlns:a": NS.a, "xmlns:r": NS.r }, [
    flag("c:roundedCorners", false),
    el("c:chart", {}, [
      element.title !== undefined && title(element.title, style, CHART_TEXT.titleScale, units),
      flag("c:autoTitleDeleted", element.title === undefined),
      el("c:plotArea", {}, [el("c:layout"), ...plot(element, context)]),
      element.legend !== undefined &&
        el("c:legend", {}, [
          el("c:legendPos", val(LEGEND_POS[element.legend])),
          flag("c:overlay", false),
        ]),
      flag("c:plotVisOnly", true),
      el("c:dispBlanksAs", val("gap")),
    ]),
    textProperties(style, units.ptToCentipoints(style.size), units),
    el("c:externalData", { "r:id": workbookId }, [el("c:autoUpdate", val(0))]),
  ]);
}

export const chartExporter: FeatureExporter<ChartElement> = {
  write(element: ChartElement, context: ExportContext) {
    const { units } = context;
    const id = context.nextShapeId();
    // The chart part and its workbook share the number (06-export.md; I130).
    const n = context.nextPartNumber("chart");
    const name = `ppt/charts/chart${n}.xml`;
    const workbookName = `ppt/embeddings/Microsoft_Excel_Worksheet${n}.xlsx`;
    context.addBinaryPart({
      name: workbookName,
      contentType: CONTENT_TYPE.spreadsheet,
      data: workbook(sheetRows(element)),
    });
    const workbookId = context.relatePart(name, RELATIONSHIP_TYPE.package, workbookName);
    const relationship = context.addPart({
      name,
      contentType: CONTENT_TYPE.chart,
      relationshipType: RELATIONSHIP_TYPE.chart,
      content: chartSpace(element, context, workbookId),
    });
    return el("p:graphicFrame", {}, [
      el("p:nvGraphicFramePr", {}, [
        el("p:cNvPr", { id, name: objectName(element.id) }),
        el("p:cNvGraphicFramePr", {}, [el("a:graphicFrameLocks", { noGrp: 1 })]),
        el("p:nvPr"),
      ]),
      el("p:xfrm", {}, [
        el("a:off", { x: units.ptToEmu(element.x), y: units.ptToEmu(element.y) }),
        el("a:ext", { cx: units.ptToEmu(element.w), cy: units.ptToEmu(element.h) }),
      ]),
      el("a:graphic", {}, [
        el("a:graphicData", { uri: GRAPHIC_DATA.chart }, [
          el("c:chart", { "xmlns:c": NS.c, "r:id": relationship }),
        ]),
      ]),
    ]);
  },
};
