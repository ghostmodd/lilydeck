/**
 * `chart` importer (features/chart.md, "Импорт"): a `p:graphicFrame` whose graphic data is
 * a chart. The chart part comes through the context; values are read only from the caches
 * (`c:numCache`, `c:strCache`) or literals of the chart XML, never from a workbook
 * (08-security.md). Bar and line groups in one plot area become a combination chart
 * (decisions.md I116). Every simplification is reported; what cannot be shown is dropped.
 */
import { centipointsToPt } from "../../internal/units.ts";
import {
  attr,
  child,
  children,
  elements,
  is,
  localName,
  namespaceOf,
  textContent,
  type XmlNode,
} from "../../internal/xml/index.ts";
import { LIMITS } from "../../schema/limits.ts";
import {
  GRAPHIC_DATA,
  NS,
  boolAttr,
  clamp,
  cleanString,
  fillElement,
  intAttr,
  readFill,
  type FeatureImporter,
  type ImportContext,
  type StringRule,
} from "../../import/contract.ts";
import {
  BAR_SPACING,
  CHART_LIMITS,
  CHART_TEXT,
  NUMBER_FORMATS,
  defaultLabelPosition,
  labelPositions,
  scaleIssue,
  type ChartElement,
  type ChartSeries,
  type LegendPosition,
  type LabelPosition,
  type NumberFormat,
  type ValueScale,
} from "./schema.ts";

type NewChart = Omit<ChartElement, "id">;
type Report = (reason: string, data?: Record<string, unknown>) => void;
type AxisName = "primary" | "secondary";

const LEGEND: Readonly<Record<string, LegendPosition>> = {
  t: "top",
  b: "bottom",
  l: "left",
  r: "right",
  tr: "right",
};
const TEXT_RULE: StringRule = { max: CHART_LIMITS.textLength, multiline: false };
/** Points read per series or category list; longer data are cut (and reported). */
const MAX_POINTS = CHART_LIMITS.categories.max;
/** Groups of one kind a combination chart may have: one per value axis. */
const MAX_GROUPS = 2;
const GENERAL = /^general$/i;

/**
 * A number format as the model sees it: undefined for General, one of `NUMBER_FORMATS`,
 * or `"other"` for anything the model cannot keep (decisions.md I119).
 */
type Format = NumberFormat | "other" | undefined;

function formatOf(code: string | undefined): Format {
  // Equivalent spellings (I126): a language tag `[$-409]`, `#0.0` for `0.0`, and a second
  // section that only negates the first (`0.0;-0.0`).
  let text = (code ?? "").trim().replace(/^\[\$-[0-9A-Fa-f]{1,8}\]/, "");
  const sections = text.split(";");
  if (sections.length === 2 && sections[1] === `-${sections[0]}`) text = sections[0] ?? "";
  text = text.replace(/^#(?=0)/, "");
  if (text === "" || GENERAL.test(text)) return undefined;
  return (NUMBER_FORMATS as readonly string[]).includes(text) ? (text as NumberFormat) : "other";
}

/** A value or category axis that shows no tick labels: deleted, or `c:tickLblPos` none (I127). */
function hiddenAxis(axis: XmlNode): boolean {
  return flagOf(axis, "delete") === true || valOf(axis, "tickLblPos") === "none";
}

/** A number child value (`c:min`, `c:majorUnit`); undefined when absent or not finite. */
function numberVal(parent: XmlNode | undefined, local: string): number | undefined {
  const raw = valOf(parent, local)?.trim();
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/** `a:graphicData` of a graphic frame. */
function graphicData(node: XmlNode): XmlNode | undefined {
  const graphic = child(node, NS.a, "graphic");
  return graphic === undefined ? undefined : child(graphic, NS.a, "graphicData");
}

/** `@val` of a child, e.g. `c:barDir/@val`. */
function valOf(parent: XmlNode | undefined, local: string): string | undefined {
  const node = parent === undefined ? undefined : child(parent, NS.c, local);
  return node === undefined ? undefined : attr(node, "val");
}

/** A boolean child such as `c:smooth`: present without `@val` means true (ECMA-376). */
function flagOf(parent: XmlNode | undefined, local: string): boolean | undefined {
  const node = parent === undefined ? undefined : child(parent, NS.c, local);
  return node === undefined ? undefined : (boolAttr(node, "val") ?? true);
}

/** Points of a cache or literal, by index; at most `MAX_POINTS` are kept. */
interface Points {
  /** `c:ptCount`, or the highest index + 1. */
  readonly count: number;
  readonly values: readonly (string | undefined)[];
  /** `c:formatCode`; a point with another format makes it `"other"`. */
  readonly format: Format;
}

function readPoints(data: XmlNode): Points {
  const values: (string | undefined)[] = [];
  let count = Math.max(0, intAttr(child(data, NS.c, "ptCount"), "val") ?? 0);
  const code = child(data, NS.c, "formatCode");
  let format = formatOf(code === undefined ? undefined : textContent(code));
  for (const pt of children(data, NS.c, "pt")) {
    const idx = intAttr(pt, "idx");
    const v = child(pt, NS.c, "v");
    if (idx === undefined || idx < 0 || v === undefined) continue;
    count = Math.max(count, idx + 1);
    const ptCode = attr(pt, "formatCode");
    if (ptCode !== undefined && formatOf(ptCode) !== format) format = "other";
    if (idx < MAX_POINTS) values[idx] = textContent(v);
  }
  return { count, values, format };
}

/**
 * The data of `c:cat`, `c:val` or `c:tx`: the cache of a reference or a literal.
 * `null` when the data live only in a workbook (a reference without a cache).
 */
function dataOf(
  parent: XmlNode | undefined,
): { points: Points; multiLevel: boolean } | null | undefined {
  if (parent === undefined) return undefined;
  for (const [ref, cache] of [
    ["strRef", "strCache"],
    ["numRef", "numCache"],
    ["multiLvlStrRef", "multiLvlStrCache"],
  ] as const) {
    const reference = child(parent, NS.c, ref);
    if (reference === undefined) continue;
    const data = child(reference, NS.c, cache);
    if (data === undefined) return null;
    if (ref !== "multiLvlStrRef") return { points: readPoints(data), multiLevel: false };
    // The first level is the lowest one, next to the axis.
    const level = child(data, NS.c, "lvl");
    const lowest = level === undefined ? undefined : readPoints(level);
    const count = Math.max(intAttr(child(data, NS.c, "ptCount"), "val") ?? 0, lowest?.count ?? 0);
    return {
      points: { count, values: lowest?.values ?? [], format: undefined },
      multiLevel: true,
    };
  }
  const literal = child(parent, NS.c, "strLit") ?? child(parent, NS.c, "numLit");
  return literal === undefined ? undefined : { points: readPoints(literal), multiLevel: false };
}

/** A cell value as a number; empty or not a finite number is a gap. */
function numberOf(value: string | undefined): number | null {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** Text of a title or axis title: rich text paragraphs, or the cached string of a reference. */
function titleText(titleNode: XmlNode): string | undefined {
  const tx = child(titleNode, NS.c, "tx");
  if (tx === undefined) return undefined;
  const rich = child(tx, NS.c, "rich");
  if (rich !== undefined) {
    return elements(rich)
      .filter((p) => is(p, NS.a, "p"))
      .map((p) =>
        elements(p)
          .map((n) => {
            if (is(n, NS.a, "br")) return " ";
            const t = is(n, NS.a, "r") || is(n, NS.a, "fld") ? child(n, NS.a, "t") : undefined;
            return t === undefined ? "" : textContent(t);
          })
          .join(""),
      )
      .join(" ");
  }
  const data = dataOf(tx);
  return data === null || data === undefined ? undefined : data.points.values[0];
}

/** Name of a series: `c:tx/c:v` or a cached reference; `null` when only a workbook has it. */
function seriesName(tx: XmlNode | undefined): string | null | undefined {
  if (tx === undefined) return undefined;
  const v = child(tx, NS.c, "v");
  if (v !== undefined) return textContent(v);
  const data = dataOf(tx);
  return data === null ? null : data?.points.values[0];
}

/** Cleans a chart string to the schema; a change reports `import/value-clamped`. */
function cleanText(raw: string, field: string, context: ImportContext): string {
  const cleaned = cleanString(raw, TEXT_RULE);
  if (cleaned.clamped) {
    context.diagnostics.add("import/value-clamped", "Chart text cut to the schema limits.", {
      data: { field, length: raw.length, max: TEXT_RULE.max },
    });
  }
  return cleaned.value;
}

/** Color of the fill element among the children of `holder`; undefined when none is set. */
function fillColor(
  holder: XmlNode | undefined,
  context: ImportContext,
  degraded: Report,
): string | undefined {
  const fill = fillElement(holder);
  if (fill === undefined) return undefined;
  const choice = readFill(fill, (parent) => context.resolveColor(parent));
  if (choice.kind === "solid" && choice.color !== undefined) return choice.color.color;
  degraded("fill", { fill: choice.kind });
  return "color" in choice ? choice.color?.color : undefined;
}

/** What a `c:dLbls` says: value labels on or off, and its own (unlinked) number format. */
interface Labels {
  /** `c:dLblPos`, as written. */
  readonly position: string | undefined;
  readonly shown: boolean | undefined;
  readonly format: Format;
  readonly formatted: boolean;
}

function readLabels(dLbls: XmlNode | undefined, degraded: Report): Labels | undefined {
  if (dLbls === undefined) return undefined;
  if (flagOf(dLbls, "delete") === true)
    return { position: undefined, shown: false, format: undefined, formatted: false };
  if (children(dLbls, NS.c, "dLbl").length > 0) degraded("point labels");
  for (const other of ["showCatName", "showSerName", "showPercent", "showLegendKey"]) {
    if (flagOf(dLbls, other) === true) degraded("label content", { label: other });
  }
  const numFmt = unlinkedFormat(child(dLbls, NS.c, "numFmt"));
  return {
    position: valOf(dLbls, "dLblPos"),
    shown: flagOf(dLbls, "showVal"),
    format: numFmt.format,
    formatted: numFmt.present,
  };
}

/** `c:numFmt` not linked to the source: its format; linked or absent: not present. */
function unlinkedFormat(numFmt: XmlNode | undefined): { present: boolean; format: Format } {
  if (numFmt === undefined || boolAttr(numFmt, "sourceLinked") === true) {
    return { present: false, format: undefined };
  }
  return { present: true, format: formatOf(attr(numFmt, "formatCode")) };
}

/** `c:chartSpace/c:txPr`: font, size and color; missing parts take the defaults. */
function readTextStyle(root: XmlNode, context: ImportContext): NewChart["textStyle"] {
  const txPr = child(root, NS.c, "txPr");
  const p = txPr === undefined ? undefined : child(txPr, NS.a, "p");
  const pPr = p === undefined ? undefined : child(p, NS.a, "pPr");
  const defRPr = pPr === undefined ? undefined : child(pPr, NS.a, "defRPr");
  const latin = defRPr === undefined ? undefined : child(defRPr, NS.a, "latin");
  const typeface = latin === undefined ? undefined : attr(latin, "typeface");
  const font = context.resolveFont(typeface === undefined || typeface === "" ? "+mn-lt" : typeface);
  const sz = intAttr(defRPr, "sz");
  let size: number = CHART_TEXT.size;
  if (sz !== undefined) {
    const raw = centipointsToPt(sz);
    const clamped = clamp(raw, LIMITS.fontSize.min, LIMITS.fontSize.max);
    if (clamped.clamped) {
      context.diagnostics.add("import/value-clamped", "Chart text size clamped.", {
        data: { field: "textStyle.size", value: raw },
      });
    }
    size = clamped.value;
  }
  const fill = fillElement(defRPr);
  const color =
    fill === undefined ? undefined : readFill(fill, (parent) => context.resolveColor(parent));
  return {
    font,
    size,
    color:
      color !== undefined && "color" in color && color.color !== undefined
        ? color.color.color
        : CHART_TEXT.color,
  };
}

/** A chart group of the plot area (`c:barChart`, `c:lineChart`, `c:pieChart`). */
interface Group {
  readonly node: XmlNode;
  readonly name: string;
  /** `c:axId` values. */
  readonly axes: readonly string[];
  axis: AxisName;
}

/** One series as read, before the categories are known. */
interface RawSeries {
  readonly node: XmlNode;
  readonly group: Group;
  readonly line: boolean;
  readonly axis: AxisName;
  readonly name: string;
  readonly values: Points | undefined;
}

/** An integer child value clamped to a range, `import/value-clamped` when it moved. */
function rangeOf(
  parent: XmlNode,
  local: string,
  range: { min: number; max: number; default: number },
  context: ImportContext,
): number {
  const raw = intAttr(child(parent, NS.c, local), "val") ?? range.default;
  const clamped = clamp(raw, range.min, range.max);
  if (clamped.clamped) {
    context.diagnostics.add("import/value-clamped", `Chart ${local} clamped.`, {
      data: { field: local, value: raw },
    });
  }
  return clamped.value;
}

export const chartImporter: FeatureImporter = {
  matches(node) {
    if (!is(node, NS.p, "graphicFrame")) return false;
    const data = graphicData(node);
    return data !== undefined && attr(data, "uri") === GRAPHIC_DATA.chart;
  },

  async read(node, context) {
    const degraded: Report = (reason, data = {}) =>
      context.diagnostics.add("import/chart-degraded", `Chart simplified: ${reason}.`, {
        data: { reason, ...data },
      });
    const dropped = (reason: string, data: Record<string, unknown> = {}): [] => {
      context.diagnostics.add("import/chart-dropped", `Chart dropped: ${reason}.`, {
        data: { reason, ...data },
      });
      return [];
    };

    const data = graphicData(node);
    const reference = data === undefined ? undefined : child(data, NS.c, "chart");
    const id = reference === undefined ? undefined : attr(reference, "id", NS.r);
    if (id === undefined || id === "") return dropped("no chart part");
    const box = context.box(node);
    if (box === undefined || box.w <= 0 || box.h <= 0) {
      context.diagnostics.add("import/element-dropped", "Chart has no usable rectangle.", {
        data: { kind: "chart", reason: "geometry" },
      });
      return [];
    }
    const root = await context.chartPart(id);
    if (root === undefined) return [];

    const chart = child(root, NS.c, "chart");
    const plotArea = chart === undefined ? undefined : child(chart, NS.c, "plotArea");
    const groups: Group[] = (plotArea === undefined ? [] : elements(plotArea))
      .filter((c) => namespaceOf(c) === NS.c && localName(c.name).endsWith("Chart"))
      .map((g) => ({
        node: g,
        name: localName(g.name),
        axes: children(g, NS.c, "axId").map((a) => attr(a, "val") ?? ""),
        axis: "primary",
      }));
    if (groups.length === 0) return dropped("no plot");
    const names = groups.map((g) => g.name);
    /** Kinds for diagnostic data: capped, the names come from the file. */
    const kinds = names.slice(0, 8).map((k) => k.slice(0, 100));
    const other = names.find((n) => n !== "barChart" && n !== "lineChart" && n !== "pieChart");
    if (other !== undefined) return dropped("unsupported kind", { kind: other.slice(0, 100) });
    const bars = groups.filter((g) => g.name === "barChart");
    const lines = groups.filter((g) => g.name === "lineChart");
    if (names.includes("pieChart") && groups.length > 1) {
      return dropped("several chart kinds", { kinds });
    }
    if (bars.length > MAX_GROUPS || lines.length > MAX_GROUPS) {
      return dropped("too many chart groups", { kinds });
    }
    if (lines.length > 0 && bars.some((g) => valOf(g.node, "barDir") === "bar")) {
      return dropped("horizontal bars with lines");
    }

    if (box.rotation !== 0 || box.flipH || box.flipV) degraded("rotation or flip");

    // Series in their display order (`c:order`) across all groups.
    const all = groups
      .flatMap((g) => children(g.node, NS.c, "ser").map((ser) => ({ ser, g })))
      .map((item, i) => ({
        ...item,
        i,
        order: intAttr(child(item.ser, NS.c, "order"), "val") ?? i,
      }))
      .sort((a, b) => a.order - b.order || a.i - b.i);
    if (all.length === 0) return dropped("no series");
    const pie = names[0] === "pieChart";
    let picked = all;
    if (pie && all.length > 1) {
      degraded("pie with several series");
      picked = all.slice(0, 1);
    } else if (picked.length > CHART_LIMITS.series.max) {
      context.diagnostics.add("import/value-clamped", "Chart series cut to the schema limits.", {
        data: { field: "series", length: picked.length, max: CHART_LIMITS.series.max },
      });
      picked = picked.slice(0, CHART_LIMITS.series.max);
    }

    // Value axes, from the groups that keep a series after the cut: the primary one is the
    // first, unless it crosses at the maximum (a secondary axis as PowerPoint writes it); a
    // sole remaining axis is primary. Empty groups and lost series never decide (I124).
    const valueAxes = new Map(
      (plotArea === undefined ? [] : children(plotArea, NS.c, "valAx")).map((a) => [
        valOf(a, "axId") ?? "",
        a,
      ]),
    );
    const valueIdOf = (g: Group) => g.axes.find((a) => valueAxes.has(a));
    const live = groups.filter((g) => picked.some((p) => p.g === g));
    const used = [...new Set(live.map(valueIdOf).filter((a) => a !== undefined))];
    if (used.length > 2) return dropped("more than two value axes");
    const primaryId =
      used.length === 1
        ? used[0]
        : (used.find((a) => valOf(valueAxes.get(a), "crosses") !== "max") ?? used[0]);
    for (const g of groups) {
      const id = valueIdOf(g);
      g.axis =
        id === undefined || id === primaryId || primaryId === undefined ? "primary" : "secondary";
    }
    if (bars.some((g) => g.axis === "secondary" && live.includes(g))) {
      degraded("bars on the secondary axis");
    }
    const primaryBars = bars.filter((g) => g.axis === "primary" && live.includes(g));
    const same = (local: string) =>
      new Set(primaryBars.map((g) => valOf(g.node, local) ?? "")).size <= 1;
    if (!same("grouping") || !same("barDir")) degraded("merged bar groups");

    const raw: RawSeries[] = [];
    for (const [i, { ser, g }] of picked.entries()) {
      await context.pace(children(ser, NS.c, "val").length + 1);
      const name = seriesName(child(ser, NS.c, "tx"));
      const val = child(ser, NS.c, "val");
      const values = dataOf(val);
      if (values === null) return dropped("data only in a workbook");
      if (val === undefined || values === undefined) degraded("series without values");
      if (name === null) degraded("series name only in a workbook");
      const line = g.name === "lineChart";
      raw.push({
        node: ser,
        group: g,
        line,
        axis: line ? g.axis : "primary",
        name: cleanText(name ?? `Series ${i + 1}`, "series.name", context),
        values: values?.points,
      });
      if (
        children(ser, NS.c, "trendline").length > 0 ||
        children(ser, NS.c, "errBars").length > 0
      ) {
        degraded("trendlines or error bars");
      }
    }
    // Every series on the secondary axis cannot be kept: they move to the primary one.
    if (raw.length > 0 && raw.every((s) => s.axis === "secondary")) {
      degraded("no series on the primary axis");
      raw.forEach((s, i) => (raw[i] = { ...s, axis: "primary" }));
      for (const g of groups) g.axis = "primary";
    }
    const kind = pie ? "pie" : raw.some((s) => !s.line) ? "bar" : "line";

    // Categories: from the first series that has them; numbers become strings. Labels are
    // kept as they are, spaces included (G2).
    const catNode = picked.map(({ ser }) => child(ser, NS.c, "cat")).find((c) => c !== undefined);
    const cat = dataOf(catNode);
    if (cat === null) return dropped("data only in a workbook");
    if (cat?.multiLevel === true) degraded("multi-level categories");
    if (cat?.points.format === "other") degraded("number format");
    const count =
      cat?.points.count ?? raw.reduce((max, s) => Math.max(max, s.values?.count ?? 0), 0);
    if (count === 0) return dropped("no data");
    const n = Math.min(count, CHART_LIMITS.categories.max);
    if (count > n) {
      context.diagnostics.add(
        "import/value-clamped",
        "Chart categories cut to the schema limits.",
        {
          data: { field: "categories", length: count, max: n },
        },
      );
    }
    // Every value becomes a cell of the deck: charged to the import-wide grid budget
    // before the arrays are built (08-security.md, `maxGridCells`).
    context.chargeGridCells(n * Math.max(raw.length, 1));
    await context.pace(n * Math.max(raw.length, 1));
    const categories = Array.from({ length: n }, (_, j) =>
      cat === undefined
        ? String(j + 1)
        : cleanText(cat.points.values[j] ?? "", "categories", context),
    );

    // Gaps as the file displays them (`c:dispBlanksAs`, gap when absent).
    const blanks = chart === undefined ? undefined : child(chart, NS.c, "dispBlanksAs");
    const blanksAs = blanks === undefined ? "gap" : (attr(blanks, "val") ?? "zero");
    let mismatch = false;
    const series: ChartSeries[] = raw.map((s) => {
      const points = s.values;
      if (points !== undefined && points.count !== count) mismatch = true;
      // Missing values are gaps; a blank cell is drawn as 0 when the file says so.
      const values = Array.from({ length: n }, (_, j) => {
        if (points === undefined || j >= points.count) return null;
        const v = numberOf(points.values[j]);
        return v === null && blanksAs === "zero" ? 0 : v;
      });
      return { name: s.name, values };
    });
    if (mismatch) {
      if (kind === "pie") return dropped("values do not match categories");
      degraded("values do not match categories");
    }
    const hasGaps = series.some((s) => s.values.includes(null));
    if (raw.some((s) => s.line) && blanksAs === "span" && hasGaps) degraded("gaps spanned");
    if (kind === "pie") {
      const values = series[0]?.values ?? [];
      if (values.some((v) => v === null)) return dropped("gaps in a pie");
      if (values.some((v) => v !== null && v < 0)) return dropped("negative values in a pie");
      if (!(values.reduce<number>((sum, v) => sum + (v ?? 0), 0) > 0)) {
        return dropped("pie values sum to 0");
      }
    }

    const colors =
      kind === "pie"
        ? pieColors(raw[0], groups[0] as Group, n, context, degraded)
        : raw.map((s, i) => seriesColor(s, series[i] as ChartSeries, i, context, degraded));
    if (kind !== "pie") {
      for (const g of groups) {
        const own = raw.filter((s) => s.group === g);
        if ((flagOf(g.node, "varyColors") ?? false) && own.length === 1 && raw.length === 1) {
          degraded("colors by point");
        }
      }
    }

    for (const g of lines) {
      const groupMarkers = flagOf(g.node, "marker") ?? false;
      for (const s of raw.filter((r) => r.group === g)) {
        const marker = child(s.node, NS.c, "marker");
        const symbol = valOf(marker, "symbol");
        if (marker === undefined ? groupMarkers : symbol !== "none") degraded("markers");
        if (flagOf(s.node, "smooth") === true) degraded("smoothing");
      }
      const grouping = valOf(g.node, "grouping");
      if (grouping === "stacked" || grouping === "percentStacked") degraded("stacked line");
    }

    // Value labels: the chart's are those of the first group; differing series keep their own.
    const groupLabels = new Map(
      groups.map((g) => [g, readLabels(child(g.node, NS.c, "dLbls"), degraded)]),
    );
    const seriesLabels = raw.map((s) => readLabels(child(s.node, NS.c, "dLbls"), degraded));
    const chartLabels = groupLabels.get(groups[0] as Group)?.shown ?? false;
    const shown = raw.map(
      (s, i) => seriesLabels[i]?.shown ?? groupLabels.get(s.group)?.shown ?? false,
    );

    const element: NewChart = {
      type: "chart",
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      chart: kind,
      categories,
      series,
      textStyle: readTextStyle(root, context),
      colors,
    };
    if (kind === "pie") {
      if (shown[0] === true) element.dataLabels = true;
    } else {
      if (chartLabels) element.dataLabels = true;
      series.forEach((s, i) => {
        if (shown[i] !== chartLabels) s.dataLabels = shown[i] as boolean;
        if (kind === "bar" && raw[i]?.line === true) s.kind = "line";
        if (raw[i]?.axis === "secondary") s.axis = "secondary";
      });
    }

    // A missing title of a one-series chart is automatic unless it was deleted: PowerPoint
    // shows the series name (features/chart.md, "Импорт").
    const titleNode = chart === undefined ? undefined : child(chart, NS.c, "title");
    const automatic =
      series.length === 1 && flagOf(chart, "autoTitleDeleted") !== true
        ? series[0]?.name
        : undefined;
    if (titleNode !== undefined) {
      const text = titleText(titleNode) ?? automatic;
      if (text === undefined) degraded("automatic title");
      else element.title = cleanText(text, "title", context);
    } else if (automatic !== undefined) {
      element.title = automatic;
    }
    const legendNode = chart === undefined ? undefined : child(chart, NS.c, "legend");
    if (legendNode !== undefined) {
      const pos = valOf(legendNode, "legendPos") ?? "r";
      const legend = (Object.hasOwn(LEGEND, pos) ? LEGEND[pos] : undefined) ?? "right";
      if (pos !== "r" && legend === "right")
        degraded("legend position", { position: pos.slice(0, 100) });
      const entries = children(legendNode, NS.c, "legendEntry");
      if (entries.some((e) => flagOf(e, "delete") === true)) degraded("hidden legend entries");
      element.legend = legend;
    }

    const barGroup = bars.find((g) => g.axis === "primary") ?? bars[0];
    if (kind === "bar" && barGroup !== undefined) {
      if (valOf(barGroup.node, "barDir") === "bar") element.direction = "horizontal";
      const grouping = valOf(barGroup.node, "grouping");
      if (grouping === "stacked" || grouping === "percentStacked") element.grouping = grouping;
      const gapWidth = rangeOf(barGroup.node, "gapWidth", BAR_SPACING.gapWidth, context);
      if (gapWidth !== BAR_SPACING.gapWidth.default) element.gapWidth = gapWidth;
      if (element.grouping === undefined) {
        const overlap = rangeOf(barGroup.node, "overlap", BAR_SPACING.overlap, context);
        if (overlap !== BAR_SPACING.overlap.default) element.overlap = overlap;
      }
    }

    // Label positions (I129): the series' own, else its group's; the default is not kept.
    series.forEach((s, i) => {
      const own = raw[i];
      const position =
        seriesLabels[i]?.position ??
        (own === undefined ? undefined : groupLabels.get(own.group)?.position);
      if (position === undefined) return;
      const allowed = labelPositions(kind, element.grouping, s);
      if (!allowed.includes(position as LabelPosition)) {
        degraded("label position", { position: position.slice(0, 100) });
      } else if (position !== defaultLabelPosition(kind, element.grouping, s)) {
        s.labelPosition = position as LabelPosition;
      }
    });

    const formats = { primary: [] as Format[], secondary: [] as Format[] };
    if (kind === "pie") {
      const labels =
        seriesLabels[0]?.formatted === true ? seriesLabels[0] : groupLabels.get(groups[0] as Group);
      const format = chooseFormat(
        [labels?.formatted === true ? labels.format : raw[0]?.values?.format],
        degraded,
      );
      if (format !== undefined) element.valueFormat = format;
    } else if (plotArea !== undefined) {
      readAxes(
        plotArea,
        element,
        { raw, groups, valueAxes, primaryId, seriesLabels, groupLabels, shown, formats },
        context,
        degraded,
      );
    }
    return [element];
  },
};

/** Colors of the slices: `c:dPt` fills, else accents (varied) or the series color. */
function pieColors(
  s: RawSeries | undefined,
  group: Group,
  n: number,
  context: ImportContext,
  degraded: Report,
): string[] {
  const ser = s?.node;
  const varyColors = flagOf(group.node, "varyColors") ?? false;
  const own = fillColor(
    ser === undefined ? undefined : child(ser, NS.c, "spPr"),
    context,
    degraded,
  );
  const points = new Map<number, XmlNode>();
  for (const dPt of ser === undefined ? [] : children(ser, NS.c, "dPt")) {
    const idx = intAttr(child(dPt, NS.c, "idx"), "val");
    if (idx !== undefined && !points.has(idx)) points.set(idx, dPt);
  }
  const colors: string[] = [];
  for (let j = 0; j < n; j++) {
    const dPt = points.get(j);
    const color =
      dPt === undefined ? undefined : fillColor(child(dPt, NS.c, "spPr"), context, degraded);
    colors.push(color ?? (varyColors ? context.themeAccent(j) : (own ?? context.themeAccent(0))));
    if (dPt !== undefined && child(dPt, NS.c, "explosion") !== undefined)
      degraded("exploded slice");
  }
  if ((intAttr(child(group.node, NS.c, "firstSliceAng"), "val") ?? 0) % 360 !== 0) {
    degraded("first slice angle");
  }
  if (ser !== undefined && (intAttr(child(ser, NS.c, "explosion"), "val") ?? 0) !== 0) {
    degraded("exploded slice");
  }
  return colors;
}

/**
 * Color of a bar or line series. A line without fill (`a:ln/a:noFill`) is invisible:
 * `showLine: false`, and its color comes from the series fill where export keeps it.
 */
function seriesColor(
  s: RawSeries,
  out: ChartSeries,
  index: number,
  context: ImportContext,
  degraded: Report,
): string {
  const spPr = child(s.node, NS.c, "spPr");
  if (children(s.node, NS.c, "dPt").length > 0) degraded("point formatting");
  if (!s.line) return fillColor(spPr, context, degraded) ?? context.themeAccent(index);
  const ln = spPr === undefined ? undefined : child(spPr, NS.a, "ln");
  const lineFill = fillElement(ln);
  if (lineFill !== undefined && is(lineFill, NS.a, "noFill")) {
    out.showLine = false;
    return fillColor(spPr, context, degraded) ?? context.themeAccent(index);
  }
  return fillColor(ln, context, degraded) ?? context.themeAccent(index);
}

/** The model's format from candidates in priority order; disagreement or others degrade. */
function chooseFormat(candidates: readonly Format[], degraded: Report): NumberFormat | undefined {
  if (candidates.includes("other")) degraded("number format");
  const known = candidates.filter((f): f is NumberFormat | undefined => f !== "other");
  if (new Set(known).size > 1) degraded("number format");
  return known[0];
}

interface AxisScope {
  readonly raw: readonly RawSeries[];
  readonly groups: readonly Group[];
  readonly valueAxes: ReadonlyMap<string, XmlNode>;
  readonly primaryId: string | undefined;
  readonly seriesLabels: readonly (Labels | undefined)[];
  readonly groupLabels: ReadonlyMap<Group, Labels | undefined>;
  readonly shown: readonly boolean[];
  readonly formats: Record<AxisName, Format[]>;
}

/**
 * Axes of a bar or line chart: visibility, gridlines, titles and number formats of the
 * primary and secondary value axes, and the axis properties the schema cannot keep.
 */
function readAxes(
  plotArea: XmlNode,
  element: NewChart,
  scope: AxisScope,
  context: ImportContext,
  degraded: Report,
): void {
  const { raw, groups, valueAxes } = scope;
  const categoryAxes = new Map(
    [...children(plotArea, NS.c, "catAx"), ...children(plotArea, NS.c, "dateAx")].map((a) => [
      valOf(a, "axId") ?? "",
      a,
    ]),
  );
  const pairOf = (axis: AxisName) => {
    const g = groups.find((x) => x.axis === axis && raw.some((s) => s.group === x));
    return {
      category: g?.axes.map((a) => categoryAxes.get(a)).find((a) => a !== undefined),
      value: g?.axes.map((a) => valueAxes.get(a)).find((a) => a !== undefined),
    };
  };
  const secondaryUsed = raw.some((s) => s.axis === "secondary");
  const primary = pairOf("primary");
  const secondary = secondaryUsed ? pairOf("secondary") : { category: undefined, value: undefined };

  // Primary pair.
  if (primary.value === undefined) {
    element.valueAxis = false;
    element.gridlines = false;
  } else {
    if (hiddenAxis(primary.value)) element.valueAxis = false;
    if (child(primary.value, NS.c, "majorGridlines") === undefined) element.gridlines = false;
  }
  if (primary.category !== undefined && hiddenAxis(primary.category)) {
    element.categoryAxis = false;
  }
  if (secondary.value !== undefined) {
    if (hiddenAxis(secondary.value)) element.secondaryValueAxis = false;
    if (child(secondary.value, NS.c, "majorGridlines") !== undefined)
      degraded("secondary gridlines");
  }
  if (secondary.category !== undefined && flagOf(secondary.category, "delete") !== true) {
    degraded("secondary category axis");
  }

  for (const [axis, valueAxis] of [
    ["primary", primary.value],
    ["secondary", secondary.value],
  ] as const) {
    const own = element.series.filter((_, i) => raw[i]?.axis === axis);
    const nonNegative = own.every((s) => s.values.every((v) => v === null || v >= 0));
    for (const node of [valueAxis, axis === "primary" ? primary.category : undefined]) {
      if (node === undefined) continue;
      const scaling = child(node, NS.c, "scaling");
      if (valOf(scaling, "orientation") === "maxMin") degraded("reversed axis");
      if (child(scaling ?? node, NS.c, "logBase") !== undefined) degraded("logarithmic axis");
    }
    if (valueAxis !== undefined && (axis === "primary" || secondaryUsed)) {
      const scale = readScale(valueAxis, nonNegative);
      const field = axis === "primary" ? "valueScale" : "secondaryScale";
      if (scale !== undefined) {
        element[field] = scale;
        // The rules of `check` itself (I128): a scale it would reject is dropped.
        if (scaleIssue(element, field) !== undefined) {
          delete element[field];
          degraded("axis scale");
        }
      }
    }
    if (axis === "secondary" && !secondaryUsed) continue;
    const format = axisFormat(axis, valueAxis, element, scope, degraded);
    if (format !== undefined) {
      if (axis === "primary") element.valueFormat = format;
      else element.secondaryValueFormat = format;
    }
  }
  if (primary.category !== undefined) {
    const numFmt = unlinkedFormat(child(primary.category, NS.c, "numFmt"));
    if (numFmt.format === "other") degraded("number format");
  }

  const axisTitle = (
    axis: XmlNode | undefined,
    field: "categoryAxisTitle" | "valueAxisTitle" | "secondaryAxisTitle",
  ) => {
    const node = axis === undefined ? undefined : child(axis, NS.c, "title");
    if (node === undefined) return;
    const text = titleText(node);
    if (text === undefined) degraded("automatic axis title");
    else element[field] = cleanText(text, field, context);
  };
  axisTitle(primary.category, "categoryAxisTitle");
  axisTitle(primary.value, "valueAxisTitle");
  axisTitle(secondary.value, "secondaryAxisTitle");
}

/**
 * Manual scale of a value axis (I128): `c:min`, `c:max`, `c:majorUnit`. `min` 0 with
 * non-negative values is the automatic start and is not kept; the caller checks the rest.
 */
function readScale(valueAxis: XmlNode, nonNegative: boolean): ValueScale | undefined {
  const scaling = child(valueAxis, NS.c, "scaling");
  const scale: ValueScale = {};
  const min = numberVal(scaling, "min");
  const max = numberVal(scaling, "max");
  const majorUnit = numberVal(valueAxis, "majorUnit");
  if (min !== undefined && !(min === 0 && nonNegative)) scale.min = min;
  if (max !== undefined) scale.max = max;
  if (majorUnit !== undefined) scale.majorUnit = majorUnit;
  return Object.keys(scale).length === 0 ? undefined : scale;
}

/**
 * Number format of one value axis (decisions.md I119): what its labels show when they are
 * shown (their own format, else the data format), else what the visible axis shows. The
 * axis of a 100% stack is always in percent and says nothing about the values.
 */
function axisFormat(
  axis: AxisName,
  valueAxis: XmlNode | undefined,
  element: NewChart,
  scope: AxisScope,
  degraded: Report,
): NumberFormat | undefined {
  const members = scope.raw.flatMap((s, i) => (s.axis === axis ? [i] : []));
  const dataFormats = members.map((i) => scope.raw[i]?.values?.format);
  const data = dataFormats[0];
  if (new Set(dataFormats).size > 1) degraded("number format");
  const labelFormats = members
    .filter((i) => scope.shown[i] === true)
    .map((i) => {
      const own = scope.seriesLabels[i];
      const group = scope.groupLabels.get(scope.raw[i]?.group as Group);
      const labels = own?.formatted === true ? own : group;
      return labels?.formatted === true ? labels.format : scope.raw[i]?.values?.format;
    });
  const visible =
    valueAxis !== undefined &&
    !hiddenAxis(valueAxis) &&
    !(axis === "primary" && element.grouping === "percentStacked");
  const own =
    valueAxis === undefined
      ? { present: false, format: undefined }
      : unlinkedFormat(child(valueAxis, NS.c, "numFmt"));
  const shownOnAxis = visible ? (own.present ? own.format : data) : undefined;
  const candidates: Format[] = [
    ...(labelFormats.length > 0 ? labelFormats : []),
    ...(visible ? [shownOnAxis] : []),
  ];
  if (candidates.length === 0) candidates.push(data);
  return chooseFormat(candidates, degraded);
}
