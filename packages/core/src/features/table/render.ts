import {
  finite,
  record,
  type FeatureRenderer,
  type Html,
  type RenderContext,
} from "../../render/contract.ts";
import { TABLE_LIMITS, type TableElement } from "./schema.ts";

type Loose = Readonly<Record<string, unknown>>;

const VALIGN: Readonly<Record<string, string>> = { top: "top", middle: "middle", bottom: "bottom" };
/** HTML caps `colspan` at 1000; a larger value from an untrusted deck is cut to it. */
const MAX_SPAN = 1000;

const pt = (context: RenderContext, value: unknown) => `${context.number(value)}pt`;
/** An array from an untrusted deck, cut to `max` items (render insurance; 07). */
const list = (value: unknown, max: number): unknown[] =>
  Array.isArray(value) ? value.slice(0, max) : [];

/** `colspan`/`rowspan` value: an integer from 2 up, otherwise no attribute. */
function span(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 1
    ? Math.min(value, MAX_SPAN)
    : undefined;
}

/** CSS border of one side: `none`, or width, `solid` and the color with its opacity. */
function side(stroke: unknown, context: RenderContext): string {
  const source = record(stroke);
  if (source === undefined) return "none";
  return `${pt(context, finite(source.width))} solid ${context.color(source.color, source.opacity)}`;
}

function cell(source: Loose, context: RenderContext): Html {
  const fill = record(source.fill);
  const border = record(source.border) ?? {};
  const text = record(source.text);
  const valign = typeof text?.valign === "string" ? text.valign : "top";
  return context.element(
    "td",
    {
      colspan: span(source.colSpan),
      rowspan: span(source.rowSpan),
      style: {
        padding: "0",
        "vertical-align": Object.hasOwn(VALIGN, valign) ? VALIGN[valign] : "top",
        "background-color":
          fill === undefined ? undefined : context.color(fill.color, fill.opacity),
        "border-left": side(border.l, context),
        "border-top": side(border.t, context),
        "border-right": side(border.r, context),
        "border-bottom": side(border.b, context),
      },
    },
    [
      // The text block of a shape, in the flow of the cell: the row grows with the text.
      text !== undefined &&
        context.textBlock(
          text,
          { x: 0, y: 0, w: 0, h: 0 },
          { position: "relative", width: "100%", height: "auto" },
        ),
    ],
  );
}

/**
 * features/table.md, "Рендер": an HTML table with fixed layout and collapsed borders,
 * column widths on `<col>`, row heights as minimums, merges as `colspan`/`rowspan`;
 * `null` positions give no cell.
 */
export const tableRenderer: FeatureRenderer<TableElement> = {
  render(element, context) {
    const table = element as unknown as Loose;
    return context.box(element, {}, [
      context.element(
        "table",
        {
          style: {
            "table-layout": "fixed",
            "border-collapse": "collapse",
            width: pt(context, finite(table.w)),
          },
        },
        [
          context.element(
            "colgroup",
            {},
            list(table.columns, TABLE_LIMITS.columns).map((w) =>
              context.element("col", { style: { width: pt(context, finite(w)) } }),
            ),
          ),
          context.element(
            "tbody",
            {},
            list(table.rows, TABLE_LIMITS.rows).map((value) => {
              const row = record(value) ?? {};
              return context.element(
                "tr",
                { style: { height: pt(context, finite(row.height)) } },
                list(row.cells, TABLE_LIMITS.columns).map((c) => {
                  const source = record(c);
                  return source === undefined ? undefined : cell(source, context);
                }),
              );
            }),
          ),
        ],
      ),
    ]);
  },
};
