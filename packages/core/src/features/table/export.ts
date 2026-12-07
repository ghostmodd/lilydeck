import { TEXT_ANCHOR } from "../../internal/ooxml/text.ts";
import { GRAPHIC_DATA } from "../../internal/ooxml/vocabulary.ts";
import { el, type XmlFragment } from "../../internal/xml/index.ts";
import {
  fillProperties,
  objectName,
  paragraphs,
  solidFill,
  type ExportContext,
  type FeatureExporter,
  type Units,
} from "../../export/contract.ts";
import type { Stroke } from "../../schema/common.ts";
import { DEFAULT_INSET } from "../../schema/text.ts";
import type { TableCell, TableElement } from "./schema.ts";

/**
 * One cell border as `a:lnL`, `a:lnR`, `a:lnT` or `a:lnB` by the stroke rules of the shape
 * outline (`lineProperties`); an absent border is `a:noFill`, so nothing is inherited.
 */
const BORDER_LINES = {
  l: (content: readonly XmlFragment[], w?: number) => el("a:lnL", { w }, content),
  r: (content: readonly XmlFragment[], w?: number) => el("a:lnR", { w }, content),
  t: (content: readonly XmlFragment[], w?: number) => el("a:lnT", { w }, content),
  b: (content: readonly XmlFragment[], w?: number) => el("a:lnB", { w }, content),
} as const;

/** `a:tcPr` children are ordered `lnL`, `lnR`, `lnT`, `lnB`, then the fill (ECMA-376). */
const BORDER_ORDER = ["l", "r", "t", "b"] as const;

function border(side: keyof typeof BORDER_LINES, stroke: Stroke | undefined, units: Units) {
  if (stroke === undefined) return BORDER_LINES[side]([el("a:noFill")]);
  return BORDER_LINES[side](
    [solidFill(stroke.color, stroke.opacity ?? 1, units), el("a:prstDash", { val: "solid" })],
    units.ptToEmu(stroke.width),
  );
}

/** A cell: text body (one empty paragraph without text), spans, and explicit properties. */
function cell(value: TableCell, context: ExportContext): XmlFragment {
  const { units } = context;
  const colSpan = value.colSpan ?? 1;
  const rowSpan = value.rowSpan ?? 1;
  const inset = value.text?.inset ?? DEFAULT_INSET;
  return el(
    "a:tc",
    { gridSpan: colSpan > 1 ? colSpan : undefined, rowSpan: rowSpan > 1 ? rowSpan : undefined },
    [
      el("a:txBody", {}, [
        el("a:bodyPr"),
        el("a:lstStyle"),
        ...(value.text === undefined ? [el("a:p")] : paragraphs(value.text.paragraphs, context)),
      ]),
      el(
        "a:tcPr",
        {
          marL: units.ptToEmu(inset.l),
          marR: units.ptToEmu(inset.r),
          marT: units.ptToEmu(inset.t),
          marB: units.ptToEmu(inset.b),
          anchor: TEXT_ANCHOR[value.text?.valign ?? "top"],
        },
        [
          ...BORDER_ORDER.map((side) => border(side, value.border?.[side], units)),
          fillProperties(value.fill, units),
        ],
      ),
    ],
  );
}

/** A covered position (features/table.md, "Экспорт"): `hMerge` within the row, else `vMerge`. */
function covered(row: TableElement["rows"][number], column: number): XmlFragment {
  // The nearest cell to the left that spans over this column covers it within the row.
  let sameRow = false;
  for (let c = column - 1; c >= 0; c--) {
    const left = row.cells[c];
    if (left === null || left === undefined) continue;
    sameRow = c + (left.colSpan ?? 1) > column;
    break;
  }
  return el("a:tc", sameRow ? { hMerge: 1 } : { vMerge: 1 }, [
    el("a:txBody", {}, [el("a:bodyPr"), el("a:lstStyle"), el("a:p")]),
  ]);
}

/**
 * Writes a table as `p:graphicFrame` with `a:tbl` (features/table.md, "Экспорт"). No
 * table style is assigned: `a:tblPr` has no style id and no banding flags, and every
 * color and border is explicit.
 */
export const tableExporter: FeatureExporter<TableElement> = {
  write(element: TableElement, context: ExportContext) {
    const { units } = context;
    return el("p:graphicFrame", {}, [
      el("p:nvGraphicFramePr", {}, [
        el("p:cNvPr", { id: context.nextShapeId(), name: objectName(element.id) }),
        el("p:cNvGraphicFramePr", {}, [el("a:graphicFrameLocks", { noGrp: 1 })]),
        el("p:nvPr"),
      ]),
      el("p:xfrm", {}, [
        el("a:off", { x: units.ptToEmu(element.x), y: units.ptToEmu(element.y) }),
        el("a:ext", { cx: units.ptToEmu(element.w), cy: units.ptToEmu(element.h) }),
      ]),
      el("a:graphic", {}, [
        el("a:graphicData", { uri: GRAPHIC_DATA.table }, [
          el("a:tbl", {}, [
            el("a:tblPr"),
            el(
              "a:tblGrid",
              {},
              element.columns.map((w) => el("a:gridCol", { w: units.ptToEmu(w) })),
            ),
            ...element.rows.map((row) =>
              el(
                "a:tr",
                { h: units.ptToEmu(row.height) },
                row.cells.map((value, c) =>
                  value === null ? covered(row, c) : cell(value, context),
                ),
              ),
            ),
          ]),
        ]),
      ]),
    ]);
  },
};
