/**
 * `chart` renderer (features/chart.md, "Рендер"): own inline SVG. The look is approximate,
 * but data, colors, series order and the set of labels match the canonical element.
 * The element is untrusted (07): every field is read defensively and every list is cut to
 * the schema limits, so a hostile deck costs no more than a valid one.
 */
import {
  finite,
  record,
  type FeatureRenderer,
  type Html,
  type HtmlContent,
  type Rect,
  type RenderContext,
} from "../../render/contract.ts";
import {
  BAR_SPACING,
  CHART_LIMITS,
  FORMAT_RULES,
  MAX_SCALE_TICKS,
  defaultLabelPosition,
  labelPositions,
  type LabelPosition,
  NUMBER_FORMATS,
  type ChartElement,
  type NumberFormat,
} from "./schema.ts";

/** Plot area padding, pt. */
export const PLOT_MARGIN = 8;
/** Line width of a line series, pt (as `LINE_WIDTH` of the exporter). */
export const LINE_WIDTH = 2.25;
const LINE_HEIGHT = 1.2;
const GRID_COLOR = "#D9D9D9";
const AXIS_COLOR = "#BFBFBF";
const LEGEND_MARK = 0.7;
const MAX_TICKS = MAX_SCALE_TICKS;
const ELLIPSIS = "…";

type Loose = Readonly<Record<string, unknown>>;

interface Series {
  readonly name: string;
  /** Finite numbers; anything else is a gap. One per category. */
  readonly values: readonly (number | null)[];
  readonly color: unknown;
  readonly line: boolean;
  readonly secondary: boolean;
  readonly showLine: boolean;
  readonly labels: boolean;
  readonly position: LabelPosition;
}

/** A manual scale, each part a finite number or undefined. */
interface ManualScale {
  readonly min: number | undefined;
  readonly max: number | undefined;
  readonly majorUnit: number | undefined;
}

interface Chart {
  readonly kind: "bar" | "line" | "pie";
  readonly categories: readonly string[];
  readonly series: readonly Series[];
  readonly colors: readonly unknown[];
  readonly horizontal: boolean;
  readonly grouping: "clustered" | "stacked" | "percentStacked";
  readonly gapWidth: number;
  readonly overlap: number;
  readonly categoryAxis: boolean;
  readonly valueAxis: boolean;
  readonly gridlines: boolean;
  readonly scales: { readonly primary: ManualScale; readonly secondary: ManualScale };
  readonly secondaryValueAxis: boolean;
  readonly format: NumberFormat | undefined;
  readonly secondaryFormat: NumberFormat | undefined;
  readonly size: number;
  readonly font: unknown;
  readonly color: unknown;
}

/** A deck string, cut to the schema limit so that hostile lengths cost nothing. */
const asString = (value: unknown): string =>
  typeof value === "string" ? value.slice(0, CHART_LIMITS.textLength) : "";
const list = (value: unknown, max: number): readonly unknown[] =>
  Array.isArray(value) ? value.slice(0, max) : [];
const formatOf = (value: unknown): NumberFormat | undefined =>
  (NUMBER_FORMATS as readonly unknown[]).includes(value) ? (value as NumberFormat) : undefined;
const between = (value: unknown, range: { min: number; max: number; default: number }) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(Math.max(value, range.min), range.max)
    : range.default;

const finiteOrUndefined = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
function manualScale(value: unknown): ManualScale {
  const scale = record(value) ?? {};
  const majorUnit = finiteOrUndefined(scale.majorUnit);
  return {
    min: finiteOrUndefined(scale.min),
    max: finiteOrUndefined(scale.max),
    majorUnit: majorUnit !== undefined && majorUnit > 0 ? majorUnit : undefined,
  };
}

function read(element: Loose): Chart {
  const kind = element.chart === "line" || element.chart === "pie" ? element.chart : "bar";
  const categories = list(element.categories, CHART_LIMITS.categories.max).map(asString);
  const colors = list(element.colors, CHART_LIMITS.categories.max);
  const style = record(element.textStyle) ?? {};
  const size = finite(style.size);
  const chartLabels = element.dataLabels === true;
  const series = list(element.series, CHART_LIMITS.series.max).map((item, i) => {
    const s = record(item) ?? {};
    const line = kind === "line" || (kind === "bar" && s.kind === "line");
    const values = list(s.values, categories.length).map((v) =>
      typeof v === "number" && Number.isFinite(v) ? v : null,
    );
    return {
      name: asString(s.name),
      values: categories.map((_, j) => values[j] ?? null),
      color: colors[i],
      line,
      secondary: line && s.axis === "secondary",
      showLine: s.showLine !== false,
      labels: kind !== "pie" && typeof s.dataLabels === "boolean" ? s.dataLabels : chartLabels,
      position: labelPositions(kind, element.grouping, s).includes(s.labelPosition as LabelPosition)
        ? (s.labelPosition as LabelPosition)
        : defaultLabelPosition(kind, element.grouping, s),
    };
  });
  const grouping =
    element.grouping === "stacked" || element.grouping === "percentStacked"
      ? element.grouping
      : "clustered";
  return {
    kind,
    categories,
    series,
    colors,
    // Lines over horizontal bars are not a valid chart; such a chart draws vertically.
    horizontal: kind === "bar" && element.direction === "horizontal" && !series.some((s) => s.line),
    grouping: kind === "bar" ? grouping : "clustered",
    gapWidth: between(element.gapWidth, BAR_SPACING.gapWidth),
    overlap: grouping === "clustered" ? between(element.overlap, BAR_SPACING.overlap) : 100,
    categoryAxis: element.categoryAxis !== false,
    valueAxis: element.valueAxis !== false,
    gridlines: element.gridlines !== false,
    scales: {
      primary: manualScale(element.valueScale),
      secondary: manualScale(element.secondaryScale),
    },
    secondaryValueAxis: element.secondaryValueAxis !== false,
    format: formatOf(element.valueFormat),
    secondaryFormat: formatOf(element.secondaryValueFormat),
    size: size > 0 ? size : 12,
    font: style.font,
    color: style.color,
  };
}

/** `value` with exactly `decimals` decimals, thousands grouped by `,` when asked; no `-0`. */
function fixed(value: number, decimals: number, grouping: boolean): string {
  let text = value.toFixed(decimals);
  if (/^-0(\.0+)?$/.test(text)) text = text.slice(1);
  if (!grouping || /e/i.test(text)) return text;
  const [whole = "", fraction] = text.split(".");
  const sign = whole.startsWith("-") ? "-" : "";
  const digits = sign === "" ? whole : whole.slice(1);
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${grouped}${fraction === undefined ? "" : `.${fraction}`}`;
}

/**
 * A number in a label (features/chart.md, "Рендер"; I126): with a format, exactly its
 * decimals, thousands grouped by `,` for `#,##0…`, × 100 and `%` for percent formats;
 * otherwise at most two decimals, no trailing zeros.
 */
export function formatValue(value: number, format?: NumberFormat): string {
  if (format !== undefined) {
    const rule = FORMAT_RULES[format];
    const text = fixed(rule.percent ? value * 100 : value, rule.decimals, rule.grouping);
    return rule.percent ? `${text}%` : text;
  }
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? "0" : String(rounded);
}

/** Value axis: bounds and step (features/chart.md, "Рендер"; R10). */
export interface Scale {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

/**
 * Tick step from 1, 2, 5 times a power of ten giving 4 to 8 divisions (the largest such
 * step); the axis starts at 0 when no value is negative, else at the nearest tick not
 * above the minimum; it ends at the nearest tick not below the maximum.
 */
export function niceScale(low: number, high: number): Scale {
  const nonNegative = low >= 0;
  const lo = nonNegative ? 0 : low;
  let hi = Math.max(high, lo);
  if (hi === lo) hi = lo === 0 ? 1 : lo + Math.abs(lo);
  if (!Number.isFinite(hi - lo)) return { min: 0, max: 1, step: 0.2 };
  const exponent = Math.floor(Math.log10(hi - lo));
  let best: Scale | undefined;
  let fallback: { scale: Scale; distance: number } | undefined;
  for (let e = exponent + 1; e >= exponent - 2; e--) {
    for (const m of [5, 2, 1]) {
      const step = m * 10 ** e;
      const min = nonNegative ? 0 : Math.floor(lo / step) * step;
      const max = Math.ceil(hi / step) * step;
      const count = Math.round((max - min) / step);
      const scale = { min, max, step };
      if (count >= 4 && count <= 8) {
        best ??= scale;
      } else {
        const distance = count < 4 ? 4 - count : count - 8;
        if (fallback === undefined || distance < fallback.distance) fallback = { scale, distance };
      }
    }
  }
  return best ?? fallback?.scale ?? { min: lo, max: hi, step: hi - lo };
}

/** Decimals of a tick step (`0.25` → 2), at most 20. */
const stepDecimals = (step: number) => Math.min(Math.max(0, -Math.floor(Math.log10(step))), 20);

/** Tick values of a scale, without floating point noise. */
function ticks(scale: Scale): number[] {
  // From min by the step, never beyond max (a manual step need not divide the range).
  const count = Math.min(Math.floor((scale.max - scale.min) / scale.step + 1e-9), MAX_TICKS);
  return Array.from({ length: count + 1 }, (_, i) =>
    Number((scale.min + i * scale.step).toPrecision(12)),
  );
}

/** Tick label: in the axis format with as many decimals as the step needs, else like a value. */
function tickLabel(value: number, step: number, format: NumberFormat | undefined): string {
  if (format === undefined) return formatValue(value);
  const rule = FORMAT_RULES[format];
  const scale = rule.percent ? 100 : 1;
  const decimals = Math.max(rule.decimals, stepDecimals(step * scale));
  const text = fixed(value * scale, decimals, rule.grouping);
  return rule.percent ? `${text}%` : text;
}

/** The largest of `values`, at least 0. */
const largest = (values: readonly number[]) => values.reduce((max, v) => Math.max(max, v), 0);

interface Draw {
  readonly context: RenderContext;
  readonly chart: Chart;
  readonly parts: HtmlContent[];
}

/** Width of a single-line string at the chart text size (or `size`), pt. */
const widthOf = (draw: Draw, value: string, size = draw.chart.size) =>
  draw.context.textWidth(value, size);

/** `value` cut to `width` with an ellipsis when it does not fit (never clipped by the box). */
function fit(draw: Draw, value: string, width: number): string {
  if (widthOf(draw, value) <= width) return value;
  // The longest prefix that fits with the ellipsis: widths grow with the prefix, so a
  // binary search keeps the cost at O(n log n) for long labels.
  const chars = [...value];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (widthOf(draw, chars.slice(0, mid).join("") + ELLIPSIS) <= width) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0 ? "" : chars.slice(0, lo).join("") + ELLIPSIS;
}

function label(
  draw: Draw,
  value: string,
  x: number,
  y: number,
  options: { anchor?: "start" | "middle" | "end"; size?: number; rotate?: boolean } = {},
): void {
  const { context, chart } = draw;
  draw.parts.push(
    context.element(
      "text",
      {
        x,
        y,
        "font-size": options.size ?? chart.size,
        fill: context.color(chart.color),
        "text-anchor": options.anchor ?? "middle",
        "dominant-baseline": "central",
        transform:
          options.rotate === true
            ? `rotate(-90 ${context.number(x)} ${context.number(y)})`
            : undefined,
        style: { "font-family": context.fontFamily(chart.font) },
      },
      [context.escapeText(value)],
    ),
  );
}

function rect(draw: Draw, area: Rect, color: unknown): void {
  draw.parts.push(
    draw.context.element("rect", {
      x: area.x,
      y: area.y,
      width: Math.max(area.w, 0),
      height: Math.max(area.h, 0),
      fill: draw.context.color(color),
    }),
  );
}

function line(draw: Draw, x1: number, y1: number, x2: number, y2: number, color: string): void {
  draw.parts.push(
    draw.context.element("line", { x1, y1, x2, y2, stroke: color, "stroke-width": 0.75 }),
  );
}

interface LegendEntry {
  readonly name: string;
  readonly color: unknown;
  /** Key drawn as a line (a visible line series), a box, or nothing (an invisible line). */
  readonly key: "box" | "line" | "none";
}

/**
 * Legend entries (features/chart.md, "Рендер"): categories for pie; series otherwise, in
 * series order, except that vertical stacked bars with a side legend list their bar series
 * top of the stack first, then the line series (as PowerPoint does; decisions.md V13).
 */
function legendEntries(chart: Chart, side: string): LegendEntry[] {
  if (chart.kind === "pie") {
    return chart.categories.map((name, i) => ({ name, color: chart.colors[i], key: "box" }));
  }
  const entry = (s: Series): LegendEntry => ({
    name: s.name,
    color: s.color,
    key: !s.line ? "box" : s.showLine ? "line" : "none",
  });
  const stackedColumns =
    chart.kind === "bar" && !chart.horizontal && chart.grouping !== "clustered";
  if (stackedColumns && (side === "left" || side === "right")) {
    return [
      ...chart.series.filter((s) => !s.line).toReversed(),
      ...chart.series.filter((s) => s.line),
    ].map(entry);
  }
  return chart.series.map(entry);
}

/** Draws the legend on `side` of `area` and returns what is left of the area. */
function legend(draw: Draw, area: Rect, side: unknown, elementWidth: number): Rect {
  if (side !== "top" && side !== "bottom" && side !== "left" && side !== "right") return area;
  const { chart, context } = draw;
  const entries = legendEntries(chart, side);
  const size = chart.size;
  const mark = size * LEGEND_MARK;
  const gap = size * 0.4;
  const row = size * LINE_HEIGHT;
  const keyWidth = mark + gap;
  const entry = (e: LegendEntry, name: string, x: number, y: number) => {
    if (e.key === "box") rect(draw, { x, y: y - mark / 2, w: mark, h: mark }, e.color);
    if (e.key === "line") {
      draw.parts.push(
        context.element("line", {
          x1: x,
          y1: y,
          x2: x + mark,
          y2: y,
          stroke: context.color(e.color),
          "stroke-width": LINE_WIDTH,
        }),
      );
    }
    label(draw, name, x + keyWidth, y, { anchor: "start" });
  };
  if (side === "top" || side === "bottom") {
    // Entries flow into rows of the available width; an entry wider than a row is cut.
    const spacing = size;
    const items = entries.map((e) => {
      const name = fit(draw, e.name, Math.max(area.w - keyWidth, 0));
      return { e, name, width: keyWidth + widthOf(draw, name) };
    });
    const rows: (typeof items)[] = [];
    let current: typeof items = [];
    let used = 0;
    for (const item of items) {
      if (current.length > 0 && used + spacing + item.width > area.w) {
        rows.push(current);
        current = [];
        used = 0;
      }
      used += (current.length > 0 ? spacing : 0) + item.width;
      current.push(item);
    }
    if (current.length > 0) rows.push(current);
    const height = rows.length * row;
    const top = side === "top" ? area.y : area.y + area.h - height;
    rows.forEach((items, r) => {
      const total = items.reduce((sum, item) => sum + item.width, 0) + spacing * (items.length - 1);
      let x = area.x + (area.w - total) / 2;
      for (const item of items) {
        entry(item.e, item.name, x, top + r * row + row / 2);
        x += item.width + spacing;
      }
    });
    return {
      x: area.x,
      y: side === "top" ? area.y + height : area.y,
      w: area.w,
      h: area.h - height,
    };
  }
  // A side legend takes the width of its longest entry, at most half the element.
  const limit = Math.max(Math.min(elementWidth / 2, area.w) - keyWidth, 0);
  const names = entries.map((e) => fit(draw, e.name, limit));
  const width = keyWidth + largest(names.map((name) => widthOf(draw, name)));
  const x = side === "left" ? area.x : area.x + area.w - width;
  let y = area.y + area.h / 2 - (entries.length * row) / 2 + row / 2;
  entries.forEach((e, i) => {
    entry(e, names[i] ?? "", x, y);
    y += row;
  });
  return {
    x: side === "left" ? area.x + width + size : area.x,
    y: area.y,
    w: area.w - width - size,
    h: area.h,
  };
}

/** Bounds of the values drawn against one axis: per value, or per stack of bars. */
function valueRange(chart: Chart, secondary: boolean): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  const take = (v: number) => {
    low = Math.min(low, v);
    high = Math.max(high, v);
  };
  const members = chart.series.filter((s) => s.secondary === secondary);
  const stacked = !secondary && chart.grouping === "stacked";
  for (const s of members) {
    if (stacked && !s.line) continue;
    for (const v of s.values) if (v !== null) take(v);
  }
  if (stacked) {
    chart.categories.forEach((_, j) => {
      let up = 0;
      let down = 0;
      for (const s of members) {
        const v = s.line ? null : (s.values[j] ?? null);
        if (v === null) continue;
        if (v >= 0) up += v;
        else down += v;
      }
      take(up);
      take(down);
    });
  }
  return low === Infinity ? [0, 0] : [low, high];
}

/** Automatic scale of the primary or the secondary axis, from its values. */
function autoScale(chart: Chart, secondary: boolean, manual: ManualScale): Scale {
  if (!secondary && chart.grouping === "percentStacked") {
    const negative = chart.series.some((s) => !s.line && s.values.some((v) => v !== null && v < 0));
    const lines = valueRange(
      { ...chart, grouping: "clustered", series: chart.series.filter((s) => s.line) },
      false,
    );
    return niceScale(
      manual.min ?? Math.min(negative ? -1 : 0, lines[0]),
      manual.max ?? Math.max(1, lines[1]),
    );
  }
  const [low, high] = valueRange(chart, secondary);
  return niceScale(manual.min ?? low, manual.max ?? high);
}

/**
 * The scale of an axis: a manual `min`, `max` and `majorUnit` replace the automatic ones
 * (I128). An unusable manual scale (unvalidated deck) falls back to the automatic one.
 */
function scaleOf(chart: Chart, secondary: boolean): Scale {
  const manual = secondary ? chart.scales.secondary : chart.scales.primary;
  const auto = autoScale(chart, secondary, manual);
  let min = manual.min ?? auto.min;
  let max = manual.max ?? auto.max;
  if (!(min < max)) {
    // A one-sided manual bound beyond the data: the free end moves past it by five steps,
    // so the plot is empty or clipped as in PowerPoint (I128); otherwise unusable.
    const step = (bound: number) => manual.majorUnit ?? niceScale(0, Math.abs(bound) || 1).step;
    if (manual.min !== undefined && manual.max === undefined) max = min + 5 * step(min);
    else if (manual.max !== undefined && manual.min === undefined) min = max - 5 * step(max);
    else
      return autoScale(chart, secondary, { min: undefined, max: undefined, majorUnit: undefined });
    if (!(min < max) || !Number.isFinite(max - min)) {
      return autoScale(chart, secondary, { min: undefined, max: undefined, majorUnit: undefined });
    }
  }
  const step =
    manual.majorUnit ??
    (manual.min === undefined && manual.max === undefined ? auto.step : niceScale(min, max).step);
  return { min, max, step: (max - min) / step > MAX_TICKS ? (max - min) / MAX_TICKS : step };
}

type Position = (value: number) => number;
/** A value label: text, position and text anchor. */
type Label = [string, number, number, ("start" | "middle" | "end")?];
/** Distance of a label from its bar end or point, in text sizes. */
const LABEL_OFFSET = 0.7;

/** Bar and line charts: axes, gridlines, bars, lines and labels. */
function cartesian(draw: Draw, area: Rect, element: Loose): void {
  const { chart } = draw;
  const size = chart.size;
  const row = size * LINE_HEIGHT;
  const hasSecondary = chart.series.some((s) => s.secondary);
  const primary = scaleOf(chart, false);
  const secondary = hasSecondary ? scaleOf(chart, true) : undefined;
  const primaryFormat = chart.grouping === "percentStacked" ? "0%" : chart.format;
  const primaryTicks = ticks(primary);
  const secondaryTicks = secondary === undefined ? [] : ticks(secondary);
  const tickText = (scale: Scale, t: number, format: NumberFormat | undefined) =>
    tickLabel(t, scale.step, format);
  const tickWidth = (scale: Scale, values: number[], format: NumberFormat | undefined) =>
    largest(values.map((t) => widthOf(draw, tickText(scale, t, format))));
  const titles = {
    category:
      element.categoryAxisTitle !== undefined ? asString(element.categoryAxisTitle) : undefined,
    value: element.valueAxisTitle !== undefined ? asString(element.valueAxisTitle) : undefined,
    secondary:
      hasSecondary && element.secondaryAxisTitle !== undefined
        ? asString(element.secondaryAxisTitle)
        : undefined,
  };
  const showSecondary = secondary !== undefined && chart.secondaryValueAxis;

  // Reserve label and title space along the axes.
  const categoryWidth = chart.categoryAxis
    ? largest(chart.categories.map((c) => widthOf(draw, c)))
    : 0;
  let plot: Rect;
  if (chart.horizontal) {
    const left =
      Math.min(categoryWidth + size * 0.5, area.w / 3) + (titles.category !== undefined ? row : 0);
    const bottom = (chart.valueAxis ? row : 0) + (titles.value !== undefined ? row : 0);
    plot = { x: area.x + left, y: area.y, w: area.w - left, h: area.h - bottom };
  } else {
    const left =
      (chart.valueAxis ? tickWidth(primary, primaryTicks, primaryFormat) + size * 0.5 : 0) +
      (titles.value !== undefined ? row : 0);
    const right =
      (showSecondary
        ? tickWidth(secondary, secondaryTicks, chart.secondaryFormat) + size * 0.5
        : 0) + (titles.secondary !== undefined ? row : 0);
    const bottom = (chart.categoryAxis ? row : 0) + (titles.category !== undefined ? row : 0);
    plot = { x: area.x + left, y: area.y, w: area.w - left - right, h: area.h - bottom };
  }
  // Value → position along the value axis (y for vertical, x for horizontal); values
  // beyond the axis (bars from 0 when every value is negative) stop at its ends.
  const positionOf =
    (scale: Scale): Position =>
    (v) => {
      const t = (Math.min(Math.max(v, scale.min), scale.max) - scale.min) / (scale.max - scale.min);
      return chart.horizontal ? plot.x + t * plot.w : plot.y + plot.h - t * plot.h;
    };
  const position = positionOf(primary);
  const secondaryPosition = secondary === undefined ? position : positionOf(secondary);

  // Gridlines and tick labels of the primary axis; tick labels of the secondary axis.
  for (const t of primaryTicks) {
    const p = position(t);
    const text = tickText(primary, t, primaryFormat);
    if (chart.horizontal) {
      if (chart.gridlines) line(draw, p, plot.y, p, plot.y + plot.h, GRID_COLOR);
      if (chart.valueAxis) label(draw, text, p, plot.y + plot.h + row / 2);
    } else {
      if (chart.gridlines) line(draw, plot.x, p, plot.x + plot.w, p, GRID_COLOR);
      if (chart.valueAxis) label(draw, text, plot.x - size * 0.5, p, { anchor: "end" });
    }
  }
  if (showSecondary) {
    for (const t of secondaryTicks) {
      label(
        draw,
        tickText(secondary, t, chart.secondaryFormat),
        plot.x + plot.w + size * 0.5,
        secondaryPosition(t),
        {
          anchor: "start",
        },
      );
    }
  }
  const n = Math.max(chart.categories.length, 1);
  const band = (chart.horizontal ? plot.h : plot.w) / n;
  // Category j → start of its band; the first category is at the left, or at the bottom
  // for horizontal bars (as PowerPoint draws them).
  const bandStart = (j: number) =>
    chart.horizontal ? plot.y + plot.h - (j + 1) * band : plot.x + j * band;
  chart.categories.forEach((c, j) => {
    if (!chart.categoryAxis) return;
    const middle = bandStart(j) + band / 2;
    if (chart.horizontal) label(draw, c, plot.x - size * 0.5, middle, { anchor: "end" });
    else label(draw, c, middle, plot.y + plot.h + row / 2);
  });
  // The category axis line is always drawn.
  const base = position(Math.min(Math.max(0, primary.min), primary.max));
  if (chart.horizontal) line(draw, base, plot.y, base, plot.y + plot.h, AXIS_COLOR);
  else line(draw, plot.x, base, plot.x + plot.w, base, AXIS_COLOR);

  if (titles.category !== undefined) {
    if (chart.horizontal)
      label(draw, titles.category, area.x + row / 2, plot.y + plot.h / 2, { rotate: true });
    else label(draw, titles.category, plot.x + plot.w / 2, area.y + area.h - row / 2);
  }
  if (titles.value !== undefined) {
    if (chart.horizontal) label(draw, titles.value, plot.x + plot.w / 2, area.y + area.h - row / 2);
    else label(draw, titles.value, area.x + row / 2, plot.y + plot.h / 2, { rotate: true });
  }
  if (titles.secondary !== undefined) {
    label(draw, titles.secondary, area.x + area.w - row / 2, plot.y + plot.h / 2, { rotate: true });
  }

  const labels: Label[] = [];
  bars(draw, position, bandStart, band, labels);
  lines(draw, { primary: position, secondary: secondaryPosition }, bandStart, band, labels);
  for (const [text, x, y, anchor] of labels)
    label(draw, text, x, y, { anchor: anchor ?? "middle" });
}

function bars(
  draw: Draw,
  position: Position,
  bandStart: (j: number) => number,
  band: number,
  labels: Label[],
): void {
  const { chart } = draw;
  const series = chart.series.filter((s) => !s.line);
  if (series.length === 0) return;
  const k = series.length;
  const stacked = chart.grouping !== "clustered";
  const overlap = chart.overlap / 100;
  const gap = chart.gapWidth / 100;
  // Group width in bar widths: k bars minus their overlaps, or one bar when stacked.
  const group = stacked ? 1 : k - (k - 1) * overlap;
  const width = band / (group + gap);
  const step = stacked ? 0 : width * (1 - overlap);
  chart.categories.forEach((_, j) => {
    let up = 0;
    let down = 0;
    // 100% stacks divide each value by the sum of the category's absolute values.
    const total =
      chart.grouping === "percentStacked"
        ? series.reduce((sum, s) => sum + Math.abs(s.values[j] ?? 0), 0)
        : 1;
    series.forEach((s, i) => {
      const raw = s.values[j] ?? null;
      if (raw === null) return;
      const v = total > 0 ? raw / total : 0;
      // The first series is nearest the origin: at the left, or at the bottom when horizontal.
      const slot = chart.horizontal ? k - 1 - i : i;
      const offset = chart.horizontal
        ? bandStart(j) + (width * gap) / 2 + (stacked ? 0 : slot * step)
        : bandStart(j) + (width * gap) / 2 + slot * step;
      let from = 0;
      if (stacked) {
        from = v >= 0 ? up : down;
        if (v >= 0) up += v;
        else down += v;
      }
      const a = position(from);
      const b = position(from + v);
      const lo = Math.min(a, b);
      const extent = Math.abs(b - a);
      rect(
        draw,
        chart.horizontal
          ? { x: lo, y: offset, w: extent, h: width }
          : { x: offset, y: lo, w: width, h: extent },
        s.color,
      );
      if (!s.labels) return;
      // Along the bar from its base `a` to its end `b` (features/chart.md, "Рендер").
      const across = offset + width / 2;
      const dir = Math.sign(b - a) || (chart.horizontal ? 1 : -1);
      const gapOut = chart.size * LABEL_OFFSET;
      const along =
        s.position === "ctr"
          ? (a + b) / 2
          : s.position === "inEnd"
            ? b - dir * gapOut
            : s.position === "inBase"
              ? a + dir * gapOut
              : b + dir * gapOut;
      const text = formatValue(raw, chart.format);
      labels.push(chart.horizontal ? [text, along, across] : [text, across, along]);
    });
  });
}

/** A label beside a line point: above, below, left, right or on it. */
function lineLabel(
  text: string,
  x: number,
  y: number,
  position: LabelPosition,
  size: number,
): Label {
  const gap = size * LABEL_OFFSET;
  switch (position) {
    case "t":
      return [text, x, y - gap - size * 0.1];
    case "b":
      return [text, x, y + gap + size * 0.1];
    case "l":
      return [text, x - gap, y, "end"];
    case "ctr":
      return [text, x, y];
    default:
      return [text, x + gap, y, "start"];
  }
}

function lines(
  draw: Draw,
  positions: { primary: Position; secondary: Position },
  bandStart: (j: number) => number,
  band: number,
  labels: Label[],
): void {
  const { chart, context } = draw;
  for (const s of chart.series) {
    if (!s.line) continue;
    const position = s.secondary ? positions.secondary : positions.primary;
    const format = s.secondary ? chart.secondaryFormat : chart.format;
    let d = "";
    let open = false;
    chart.categories.forEach((_, j) => {
      const v = s.values[j] ?? null;
      if (v === null) {
        open = false; // A gap breaks the line.
        return;
      }
      const x = bandStart(j) + band / 2;
      const y = position(v);
      d += `${open ? "L" : "M"}${context.number(x)} ${context.number(y)}`;
      open = true;
      if (s.labels) labels.push(lineLabel(formatValue(v, format), x, y, s.position, chart.size));
    });
    if (d === "" || !s.showLine) continue;
    draw.parts.push(
      context.element("path", {
        d,
        fill: "none",
        stroke: context.color(s.color),
        "stroke-width": LINE_WIDTH,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  }
}

/** Pie: sectors clockwise from the top in category order. */
function pie(draw: Draw, area: Rect): void {
  const { chart, context } = draw;
  const values = (chart.series[0]?.values ?? []).map((v) => (v !== null && v > 0 ? v : 0));
  const total = values.reduce((sum, v) => sum + v, 0);
  if (!(total > 0)) return;
  const r = Math.max(Math.min(area.w, area.h) / 2, 0);
  const cx = area.x + area.w / 2;
  const cy = area.y + area.h / 2;
  const n = context.number;
  const point = (angle: number, radius: number) =>
    [cx + radius * Math.sin(angle), cy - radius * Math.cos(angle)] as const;
  const labels: Label[] = [];
  const shown = chart.series[0]?.labels === true;
  let start = 0;
  values.forEach((v, j) => {
    if (v === 0) return;
    const sweep = (v / total) * 2 * Math.PI;
    const color = context.color(chart.colors[j]);
    if (v === total) {
      draw.parts.push(context.element("ellipse", { cx, cy, rx: r, ry: r, fill: color }));
    } else {
      const [x0, y0] = point(start, r);
      const [x1, y1] = point(start + sweep, r);
      const large = sweep > Math.PI ? 1 : 0;
      draw.parts.push(
        context.element("path", {
          d: `M${n(cx)} ${n(cy)}L${n(x0)} ${n(y0)}A${n(r)} ${n(r)} 0 ${large} 1 ${n(x1)} ${n(y1)}Z`,
          fill: color,
        }),
      );
    }
    if (shown) {
      const position = chart.series[0]?.position;
      const radius = position === "inEnd" ? 0.85 : position === "outEnd" ? 1.15 : 0.65;
      const [x, y] = point(start + sweep / 2, r * radius);
      labels.push([formatValue(chart.series[0]?.values[j] ?? 0, chart.format), x, y]);
    }
    start += sweep;
  });
  for (const [text, x, y, anchor] of labels)
    label(draw, text, x, y, { anchor: anchor ?? "middle" });
}

/** features/chart.md, "Рендер". */
export const chartRenderer: FeatureRenderer<ChartElement> = {
  render(element, context): Html {
    const loose = element as unknown as Loose;
    const chart = read(loose);
    const w = finite(loose.w);
    const h = finite(loose.h);
    const draw: Draw = { context, chart, parts: [] };
    let area: Rect = {
      x: PLOT_MARGIN,
      y: PLOT_MARGIN,
      w: w - 2 * PLOT_MARGIN,
      h: h - 2 * PLOT_MARGIN,
    };
    if (loose.title !== undefined) {
      const size = chart.size * 1.4;
      const height = size * LINE_HEIGHT;
      label(draw, asString(loose.title), w / 2, area.y + height / 2, { size });
      area = { ...area, y: area.y + height + PLOT_MARGIN, h: area.h - height - PLOT_MARGIN };
    }
    area = legend(draw, area, loose.legend, w);
    area = {
      x: area.x + PLOT_MARGIN,
      y: area.y + PLOT_MARGIN,
      w: area.w - 2 * PLOT_MARGIN,
      h: area.h - 2 * PLOT_MARGIN,
    };
    if (chart.kind === "pie") pie(draw, area);
    else cartesian(draw, area, loose);
    return context.box(element, {}, [
      context.element(
        "svg",
        {
          viewBox: `0 0 ${context.number(w)} ${context.number(h)}`,
          style: {
            position: "absolute",
            left: "0",
            top: "0",
            width: "100%",
            height: "100%",
            overflow: "visible",
          },
        },
        draw.parts,
      ),
    ]);
  },
};
