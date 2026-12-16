import type { FeatureOutliner } from "../contract.ts";
import type { ChartElement, LegendPosition, NumberFormat } from "./schema.ts";

/** `Legend` of 04-semantic.md: a position, or `"none"` for an explicit absence. */
export type ChartLegend = LegendPosition | "none";

/** `ChartValueSeries` of 04-semantic.md: a series without its styling. */
export interface ChartValueSeries {
  readonly name: string;
  readonly values: (number | null)[];
  readonly kind?: "bar" | "line";
  readonly axis?: "secondary";
}

interface ChartValueBase {
  readonly categories: string[];
  readonly series: ChartValueSeries[];
  readonly title?: string;
  readonly legend: ChartLegend;
  readonly dataLabels?: boolean;
  readonly valueFormat?: NumberFormat;
}

interface AxesValue {
  readonly categoryAxisTitle?: string;
  readonly valueAxisTitle?: string;
  readonly secondaryAxisTitle?: string;
  readonly secondaryValueFormat?: NumberFormat;
}

/** `ChartValue` of 04-semantic.md: chart data without geometry, colors and styling. */
export type ChartValue =
  | (ChartValueBase &
      AxesValue & {
        readonly chart: "bar";
        readonly direction?: "vertical" | "horizontal";
        readonly grouping?: "clustered" | "stacked" | "percentStacked";
      })
  | (ChartValueBase & AxesValue & { readonly chart: "line" })
  | (ChartValueBase & { readonly chart: "pie" });

export interface ChartOutline {
  readonly id: string;
  readonly type: "chart";
  readonly chart: ChartValue;
}

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };

const AXIS_TITLES = ["categoryAxisTitle", "valueAxisTitle", "secondaryAxisTitle"] as const;

/**
 * The legend is always given: an element without one projects as `"none"`, because
 * `setSlot` would otherwise put the creation default back (04-semantic.md, Outline).
 * Series kind, axis and number formats are data; line visibility, per-series labels,
 * axis visibility, gridlines and bar spacing are styling and stay out (decisions.md I116).
 */
export const chartOutliner: FeatureOutliner<ChartElement, ChartOutline> = {
  outline(element) {
    const legend: ChartLegend = element.legend ?? "none";
    const base = {
      categories: [...element.categories],
      series: element.series.map((s) => ({
        name: s.name,
        values: [...s.values],
        ...optional("kind", s.kind),
        ...optional("axis", s.axis),
      })),
      ...optional("title", element.title),
      legend,
      ...optional("dataLabels", element.dataLabels),
      ...optional("valueFormat", element.valueFormat),
    };
    const axes = {
      ...optional("categoryAxisTitle", element.categoryAxisTitle),
      ...optional("valueAxisTitle", element.valueAxisTitle),
      ...optional("secondaryAxisTitle", element.secondaryAxisTitle),
      ...optional("secondaryValueFormat", element.secondaryValueFormat),
    };
    const chart: ChartValue =
      element.chart === "bar"
        ? {
            chart: "bar",
            ...base,
            ...optional("direction", element.direction),
            ...optional("grouping", element.grouping),
            ...axes,
          }
        : element.chart === "line"
          ? { chart: "line", ...base, ...axes }
          : { chart: "pie", ...base };
    return { id: element.id, type: "chart", chart };
  },
  /** The title, the categories, the series names and the axis titles. */
  texts(element) {
    const titled = (key: "title" | (typeof AXIS_TITLES)[number]) => {
      const text = element[key];
      return text === undefined ? [] : [{ path: `/${key}`, text }];
    };
    return [
      ...titled("title"),
      ...element.categories.map((text, i) => ({ path: `/categories/${i}`, text })),
      ...element.series.map((s, i) => ({ path: `/series/${i}/name`, text: s.name })),
      ...AXIS_TITLES.flatMap(titled),
    ];
  },
};
