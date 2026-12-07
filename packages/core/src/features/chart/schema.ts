import { z } from "zod";
import { appendPointer } from "../../diagnostics/pointer.ts";
import { diagnostic } from "../../diagnostics/result.ts";
import type { Diagnostic } from "../../diagnostics/types.ts";
import { elementBaseShape } from "../../schema/common.ts";
import { LIMITS } from "../../schema/limits.ts";
import { annotate, withDefault } from "../../schema/meta.ts";
import { isRecord } from "../../schema/walk.ts";
import { ColorSchema, FontNameSchema, SINGLE_LINE_PATTERN, pt } from "../../schema/primitives.ts";
import type { CheckContext, FeatureSchema } from "../contract.ts";

export const CHART_KINDS = ["bar", "line", "pie"] as const;
export const LEGEND_POSITIONS = ["top", "bottom", "left", "right"] as const;
export const BAR_DIRECTIONS = ["vertical", "horizontal"] as const;
export const BAR_GROUPINGS = ["clustered", "stacked", "percentStacked"] as const;
export const SERIES_KINDS = ["bar", "line"] as const;
/** Percent formats of PowerPoint (decisions.md I119); absence means General. */
export const NUMBER_FORMATS = [
  "0",
  "0.0",
  "0.00",
  "#,##0",
  "#,##0.0",
  "#,##0.00",
  "0%",
  "0.0%",
  "0.00%",
] as const;
/** How each number format writes a number (features/chart.md, "Рендер"; I126). */
export const FORMAT_RULES = {
  "0": { decimals: 0, grouping: false, percent: false },
  "0.0": { decimals: 1, grouping: false, percent: false },
  "0.00": { decimals: 2, grouping: false, percent: false },
  "#,##0": { decimals: 0, grouping: true, percent: false },
  "#,##0.0": { decimals: 1, grouping: true, percent: false },
  "#,##0.00": { decimals: 2, grouping: true, percent: false },
  "0%": { decimals: 0, grouping: false, percent: true },
  "0.0%": { decimals: 1, grouping: false, percent: true },
  "0.00%": { decimals: 2, grouping: false, percent: true },
} as const satisfies Record<
  (typeof NUMBER_FORMATS)[number],
  { decimals: number; grouping: boolean; percent: boolean }
>;
/** Label positions (`c:dLblPos`) by what the series is drawn as (I129). */
export const LABEL_POSITIONS = {
  bar: ["outEnd", "inEnd", "ctr", "inBase"],
  line: ["t", "b", "l", "r", "ctr"],
  pie: ["bestFit", "outEnd", "inEnd", "ctr"],
} as const;
const ALL_LABEL_POSITIONS = [
  "outEnd",
  "inEnd",
  "ctr",
  "inBase",
  "t",
  "b",
  "l",
  "r",
  "bestFit",
] as const;
/** Most ticks of a value axis, validated for manual scales and enforced by render (I128). */
export const MAX_SCALE_TICKS = 1000;
/** Bar gap width and overlap, percent of a bar width (`c:gapWidth`, `c:overlap`). */
export const BAR_SPACING = {
  gapWidth: { min: 0, max: 500, default: 150 },
  overlap: { min: -100, max: 100, default: 0 },
} as const;

/** Rules of features/chart.md, "Правила валидации"; all are checked by `check` below. */
export const CHART_LIMITS = {
  categories: { min: 1, max: 200 },
  series: { min: 1, max: 50 },
  /** `title`, axis titles, series names, categories. */
  textLength: 500,
} as const;

/**
 * Text style of an imported chart without `c:chartSpace/c:txPr` (features/chart.md,
 * "Импорт"); the font is the theme minor font. Also the size factor of the title.
 */
export const CHART_TEXT = { size: 12, color: "#595959", titleScale: 1.4 } as const;

/**
 * Fields that only some kinds have (features/chart.md, "Схема"). The schema is one strict
 * object, because the element union is discriminated by `type` and the semantic layer
 * derives schemas with `.omit`; `check` reports these fields on another kind as
 * `schema/unknown-field`, exactly as a strict per-kind object would (decisions.md I108).
 */
export const KIND_FIELDS = {
  direction: ["bar"],
  grouping: ["bar"],
  gapWidth: ["bar"],
  overlap: ["bar"],
  categoryAxisTitle: ["bar", "line"],
  valueAxisTitle: ["bar", "line"],
  valueAxis: ["bar", "line"],
  gridlines: ["bar", "line"],
  secondaryAxisTitle: ["bar", "line"],
  secondaryValueFormat: ["bar", "line"],
  secondaryValueAxis: ["bar", "line"],
  categoryAxis: ["bar", "line"],
  valueScale: ["bar", "line"],
  secondaryScale: ["bar", "line"],
} as const satisfies Record<string, readonly (typeof CHART_KINDS)[number][]>;

/**
 * JSON Schema view of the per-kind rules: a field of `KIND_FIELDS` on another kind is
 * rejected, a pie has one series. Declared for the generated JSON Schema only; `check`
 * enforces the same rules.
 */
const kindRules = CHART_KINDS.map((kind) => {
  const foreign: [string, unknown][] = Object.entries(KIND_FIELDS)
    .filter(([, kinds]) => !(kinds as readonly string[]).includes(kind))
    .map(([field]) => [field, false]);
  if (kind === "pie") foreign.push(["series", { maxItems: 1 }]);
  return foreign.length === 0
    ? undefined
    : {
        if: { properties: { chart: { const: kind } }, required: ["chart"] },
        then: { properties: Object.fromEntries(foreign) },
      };
}).filter((rule) => rule !== undefined);

/**
 * A chart string: deck characters (01-canonical.md). Its length is a chart rule
 * (`schema/chart-data` from `check`); `maxLength` is declared for the JSON Schema only.
 */
const chartText = () =>
  z
    .string()
    .regex(SINGLE_LINE_PATTERN, {
      message: "Contains a character that is not allowed (control or non-XML character).",
    })
    .meta({ maxLength: CHART_LIMITS.textLength });

const NumberFormatSchema = z.enum(NUMBER_FORMATS);

/** Manual scale of a value axis; an absent field is chosen automatically. */
export const ValueScaleSchema = z.strictObject({
  min: z.number().exactOptional(),
  max: z.number().exactOptional(),
  /** Tick step. */
  majorUnit: z.number().exactOptional(),
});

export const ChartSeriesSchema = z.strictObject({
  name: chartText(),
  /** `null` is a gap. */
  values: z.array(z.number().nullable()).meta({ maxItems: CHART_LIMITS.categories.max }),
  /** Bar charts only: `line` draws the series as a line over the bars. */
  kind: withDefault(z.enum(SERIES_KINDS), "bar"),
  /** Line series only: the series belongs to the secondary value axis on the right. */
  axis: z.enum(["secondary"]).exactOptional(),
  /** Line series only: `false` draws no line, only the value labels. */
  showLine: withDefault(z.boolean(), true),
  /** Value labels of this series when they differ from the chart's; not on pie. */
  dataLabels: z.boolean().exactOptional(),
  /** Where the series' value labels go; absence is PowerPoint's default (I129). */
  labelPosition: z.enum(ALL_LABEL_POSITIONS).exactOptional(),
});

export const ChartTextStyleSchema = z.strictObject({
  font: FontNameSchema,
  size: pt(LIMITS.fontSize),
  color: ColorSchema,
});

export const ChartElementSchema = z
  .strictObject({
    type: z.literal("chart"),
    ...elementBaseShape,
    chart: z.enum(CHART_KINDS),
    categories: z.array(chartText()).meta({
      minItems: CHART_LIMITS.categories.min,
      maxItems: CHART_LIMITS.categories.max,
    }),
    series: z
      .array(ChartSeriesSchema)
      .meta({ minItems: CHART_LIMITS.series.min, maxItems: CHART_LIMITS.series.max }),
    title: chartText().exactOptional(),
    /** Absence means no legend. */
    legend: z.enum(LEGEND_POSITIONS).exactOptional(),
    /** Value labels at bars, points and slices. */
    dataLabels: withDefault(z.boolean(), false),
    /** Number format of the primary value axis, its series and labels; absence is General. */
    valueFormat: NumberFormatSchema.exactOptional(),
    textStyle: ChartTextStyleSchema,
    /** Series colors for bar and line, category colors for pie. */
    colors: z.array(ColorSchema),
    direction: withDefault(z.enum(BAR_DIRECTIONS), "vertical"),
    grouping: withDefault(z.enum(BAR_GROUPINGS), "clustered"),
    gapWidth: withDefault(
      z.int().min(BAR_SPACING.gapWidth.min).max(BAR_SPACING.gapWidth.max),
      BAR_SPACING.gapWidth.default,
    ),
    overlap: withDefault(
      z.int().min(BAR_SPACING.overlap.min).max(BAR_SPACING.overlap.max),
      BAR_SPACING.overlap.default,
    ),
    categoryAxisTitle: chartText().exactOptional(),
    valueAxisTitle: chartText().exactOptional(),
    /** `false`: no category labels; the category axis line stays. */
    categoryAxis: withDefault(z.boolean(), true),
    /** `false`: the value axis is not drawn (no tick labels). */
    valueAxis: withDefault(z.boolean(), true),
    valueScale: ValueScaleSchema.exactOptional(),
    /** Gridlines at the ticks of the primary value axis. */
    gridlines: withDefault(z.boolean(), true),
    secondaryAxisTitle: chartText().exactOptional(),
    secondaryValueFormat: NumberFormatSchema.exactOptional(),
    secondaryValueAxis: withDefault(z.boolean(), true),
    secondaryScale: ValueScaleSchema.exactOptional(),
  })
  .meta({ allOf: kindRules });

/**
 * Normal form (features/chart.md, "Схема"): a series' `dataLabels` equal to the chart's
 * is removed. Runs on values that may not have passed `validate`, so it reads defensively.
 */
annotate(ChartElementSchema, {
  normalize(value) {
    if (!isRecord(value) || !Array.isArray(value.series)) return value;
    const chartLabels = value.dataLabels === true;
    const series = value.series.map((s: unknown) => {
      if (!isRecord(s)) return s;
      const out: Record<string, unknown> = { ...s };
      if (out.dataLabels === chartLabels) delete out.dataLabels;
      if (out.labelPosition === defaultLabelPosition(value.chart, value.grouping, s)) {
        delete out.labelPosition;
      }
      return out;
    });
    const result: Record<string, unknown> = { ...value, series };
    for (const [field, secondary] of [
      ["valueScale", false],
      ["secondaryScale", true],
    ] as const) {
      const scale = result[field];
      if (!isRecord(scale)) continue;
      const own = axisSeries(
        value.chart,
        series.filter((s): s is Record<string, unknown> => isRecord(s)),
        secondary,
      );
      const nonNegative = own.every(
        (s) =>
          isRecord(s) &&
          Array.isArray(s.values) &&
          s.values.every((v) => typeof v !== "number" || v >= 0),
      );
      const out: Record<string, unknown> = { ...scale };
      if (out.min === 0 && nonNegative) delete out.min;
      if (Object.keys(out).length === 0) delete result[field];
      else result[field] = out;
    }
    return result;
  },
});

export type ChartElement = z.infer<typeof ChartElementSchema>;
export type ChartKind = ChartElement["chart"];
export type ChartSeries = z.infer<typeof ChartSeriesSchema>;
export type ChartTextStyle = z.infer<typeof ChartTextStyleSchema>;
export type LegendPosition = (typeof LEGEND_POSITIONS)[number];
export type NumberFormat = (typeof NUMBER_FORMATS)[number];
export type LabelPosition = (typeof ALL_LABEL_POSITIONS)[number];
export type ValueScale = z.infer<typeof ValueScaleSchema>;

/**
 * Label position PowerPoint uses without `c:dLblPos` (I129): `outEnd` for clustered bars,
 * `ctr` for stacked bars, `r` for lines, `bestFit` for pie slices.
 */
export function defaultLabelPosition(
  chart: unknown,
  grouping: unknown,
  series: { kind?: unknown },
): LabelPosition {
  if (chart === "pie") return "bestFit";
  if (isLineSeries(chart, series)) return "r";
  return grouping === "stacked" || grouping === "percentStacked" ? "ctr" : "outEnd";
}

/** Positions allowed for a series (features/chart.md, "Правила валидации"). */
export function labelPositions(
  chart: unknown,
  grouping: unknown,
  series: { kind?: unknown },
): readonly LabelPosition[] {
  if (chart === "pie") return LABEL_POSITIONS.pie;
  if (isLineSeries(chart, series)) return LABEL_POSITIONS.line;
  const stacked = grouping === "stacked" || grouping === "percentStacked";
  return stacked ? LABEL_POSITIONS.bar.filter((p) => p !== "outEnd") : LABEL_POSITIONS.bar;
}

/** A series drawn as a line: every series of a line chart, `kind: "line"` of a bar chart. */
export function isLineSeries(chart: unknown, series: { kind?: unknown }): boolean {
  return chart === "line" || (chart === "bar" && series.kind === "line");
}

/** Number of colors the chart needs: one per series, or one per category for pie. */
export function colorCount(element: Pick<ChartElement, "chart" | "categories" | "series">): number {
  return element.chart === "pie" ? element.categories.length : element.series.length;
}

/** True when no value is negative; the value axis then starts at 0 (features/chart.md, R10, I117). */
export function allNonNegative(series: readonly { values: readonly unknown[] }[]): boolean {
  return series.every((s) => s.values.every((v) => typeof v !== "number" || v >= 0));
}

/** What scale validity needs from an element (also built by the importer). */
type ScaleSource = Pick<
  ChartElement,
  "chart" | "series" | "grouping" | "valueScale" | "secondaryScale"
>;

/**
 * Series of one value axis: secondary line series, or every other series. Export
 * (`axes`), normalize and the scale rules select them the same way.
 */
export function axisSeries<S extends { kind?: unknown; axis?: unknown }>(
  chart: unknown,
  series: readonly S[],
  secondary: boolean,
): S[] {
  return series.filter((s) => (isLineSeries(chart, s) && s.axis === "secondary") === secondary);
}

/** Data range drawn against an axis: values, stacks of bars, or shares of a 100% stack. */
function dataRange(element: ScaleSource, secondary: boolean): [number, number] | undefined {
  const members = axisSeries(element.chart, element.series, secondary);
  let low = Infinity;
  let high = -Infinity;
  const take = (v: number) => {
    low = Math.min(low, v);
    high = Math.max(high, v);
  };
  const grouping = secondary ? "clustered" : (element.grouping ?? "clustered");
  const bars = members.filter((s) => !isLineSeries(element.chart, s));
  for (const s of members) {
    if (!isLineSeries(element.chart, s) && grouping !== "clustered") continue;
    for (const v of s.values) if (v !== null) take(v);
  }
  if (grouping === "percentStacked" && bars.length > 0) {
    take(1);
    take(bars.some((s) => s.values.some((v) => v !== null && v < 0)) ? -1 : 0);
  } else if (grouping === "stacked") {
    const n = bars.reduce((max, s) => Math.max(max, s.values.length), 0);
    for (let j = 0; j < n; j++) {
      let up = 0;
      let down = 0;
      for (const s of bars) {
        const v = s.values[j] ?? null;
        if (v === null) continue;
        if (v >= 0) up += v;
        else down += v;
      }
      take(up);
      take(down);
    }
  }
  return low === Infinity ? undefined : [low, high];
}

/**
 * The first rule a manual scale breaks (features/chart.md, "Правила валидации"; I128), or
 * undefined. The low end is the effective one export writes: `min`, else 0 when the axis
 * values are non-negative; the tick count is checked over the effective range, the data
 * filling in what the scale leaves out. Shared by `check` and the importer.
 */
export function scaleIssue(
  element: ScaleSource,
  field: "valueScale" | "secondaryScale",
): { at: "" | "majorUnit"; message: string } | undefined {
  const scale = element[field];
  if (scale === undefined) return undefined;
  const secondary = field === "secondaryScale";
  const { min, max, majorUnit } = scale;
  const nonNegative = allNonNegative(axisSeries(element.chart, element.series, secondary));
  const low = min ?? (nonNegative ? 0 : undefined);
  if (low !== undefined && max !== undefined && !(low < max)) {
    return {
      at: "",
      message:
        min === undefined
          ? "Scale max must be greater than 0 when the axis values are non-negative."
          : "Scale min must be less than max.",
    };
  }
  if (majorUnit === undefined) return undefined;
  if (!(majorUnit > 0)) {
    return { at: "majorUnit", message: "Scale majorUnit must be greater than 0." };
  }
  const data = dataRange(element, secondary);
  const from = low ?? data?.[0];
  const to = max ?? data?.[1];
  if (
    from !== undefined &&
    to !== undefined &&
    to > from &&
    (to - from) / majorUnit > MAX_SCALE_TICKS
  ) {
    return { at: "majorUnit", message: `A scale has at most ${MAX_SCALE_TICKS} ticks.` };
  }
  return undefined;
}

function check(element: ChartElement, context: CheckContext): Diagnostic[] {
  const found: Diagnostic[] = [];
  const at = (...path: (string | number)[]) => appendPointer(context.path, ...path);
  const report = (message: string, path: string) =>
    found.push(diagnostic("schema/chart-data", message, { path }));

  for (const [field, kinds] of Object.entries(KIND_FIELDS)) {
    if (Object.hasOwn(element, field) && !(kinds as readonly string[]).includes(element.chart)) {
      found.push(
        diagnostic("schema/unknown-field", `A ${element.chart} chart has no field "${field}".`, {
          path: at(field),
          data: { field },
        }),
      );
    }
  }
  for (const side of ["w", "h"] as const) {
    if (element[side] <= 0) report(`Chart ${side} must be greater than 0.`, at(side));
  }

  const { categories, series } = element;
  const { min: minCategories, max: maxCategories } = CHART_LIMITS.categories;
  if (categories.length < minCategories || categories.length > maxCategories) {
    report(`A chart has ${minCategories} to ${maxCategories} categories.`, at("categories"));
  }
  if (element.chart === "pie" && series.length !== 1) {
    report("A pie chart has exactly one series.", at("series"));
  } else if (series.length < CHART_LIMITS.series.min || series.length > CHART_LIMITS.series.max) {
    report(
      `A chart has ${CHART_LIMITS.series.min} to ${CHART_LIMITS.series.max} series.`,
      at("series"),
    );
  }
  series.forEach((s, i) => {
    if (s.values.length !== categories.length) {
      report("A series has one value per category.", at("series", i, "values"));
    }
  });
  if (element.chart === "pie" && series.length === 1) {
    const values = series[0]?.values ?? [];
    let sum = 0;
    values.forEach((v, j) => {
      if (v === null || v < 0) {
        report("Pie values are non-negative numbers without gaps.", at("series", 0, "values", j));
      } else sum += v;
    });
    if (values.every((v) => v !== null && v >= 0) && !(sum > 0)) {
      report("The sum of pie values must be greater than 0.", at("series", 0, "values"));
    }
  }
  if (element.colors.length !== colorCount(element)) {
    report(
      element.chart === "pie"
        ? "A pie chart has one color per category."
        : "A chart has one color per series.",
      at("colors"),
    );
  }

  const lines = series.map((s) => isLineSeries(element.chart, s));
  series.forEach((s, i) => {
    if (Object.hasOwn(s, "kind") && element.chart !== "bar") {
      report("Only series of a bar chart have a kind.", at("series", i, "kind"));
    }
    for (const field of ["axis", "showLine"] as const) {
      if (Object.hasOwn(s, field) && !lines[i]) {
        report(`Only line series have "${field}".`, at("series", i, field));
      }
    }
    if (Object.hasOwn(s, "dataLabels") && element.chart === "pie") {
      report("Pie series have no own dataLabels.", at("series", i, "dataLabels"));
    }
  });
  if (element.chart === "bar" && series.length > 0 && lines.every(Boolean)) {
    report("A bar chart has at least one bar series.", at("series"));
  }
  if (element.chart === "bar" && element.direction === "horizontal" && lines.some(Boolean)) {
    report("Line series need vertical bars.", at("direction"));
  }
  const secondary = series.some((s, i) => lines[i] && s.axis === "secondary");
  if (series.length > 0 && series.every((s) => s.axis === "secondary")) {
    report("At least one series stays on the primary axis.", at("series"));
  }
  for (const field of [
    "secondaryAxisTitle",
    "secondaryValueFormat",
    "secondaryValueAxis",
  ] as const) {
    if (Object.hasOwn(element, field) && !secondary) {
      report(`"${field}" needs a series on the secondary axis.`, at(field));
    }
  }
  if (Object.hasOwn(element, "overlap") && (element.grouping ?? "clustered") !== "clustered") {
    report("Overlap is set only for clustered bars.", at("overlap"));
  }
  if (Object.hasOwn(element, "secondaryScale") && !secondary) {
    report('"secondaryScale" needs a series on the secondary axis.', at("secondaryScale"));
  }
  for (const field of ["valueScale", "secondaryScale"] as const) {
    const issue = scaleIssue(element, field);
    if (issue !== undefined) {
      report(issue.message, issue.at === "" ? at(field) : at(field, issue.at));
    }
  }
  series.forEach((s, i) => {
    if (
      s.labelPosition !== undefined &&
      !labelPositions(element.chart, element.grouping, s).includes(s.labelPosition)
    ) {
      report("Label position does not fit the series.", at("series", i, "labelPosition"));
    }
  });

  const max = CHART_LIMITS.textLength;
  const long = (value: string | undefined) => value !== undefined && value.length > max;
  for (const field of [
    "title",
    "categoryAxisTitle",
    "valueAxisTitle",
    "secondaryAxisTitle",
  ] as const) {
    if (long(element[field])) report(`Chart ${field} is longer than ${max}.`, at(field));
  }
  series.forEach((s, i) => {
    if (long(s.name)) report(`Series name is longer than ${max}.`, at("series", i, "name"));
  });
  categories.forEach((c, j) => {
    if (long(c)) report(`Category is longer than ${max}.`, at("categories", j));
  });
  return found;
}

export const chartFeature = {
  type: "chart",
  schema: ChartElementSchema,
  check,
} satisfies FeatureSchema<typeof ChartElementSchema>;
