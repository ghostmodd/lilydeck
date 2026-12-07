/**
 * `table` importer (features/table.md, "Импорт"): `p:graphicFrame` with `a:tbl`. Merges
 * become spans and `null` positions; the table style contributes its `wholeTbl`,
 * `firstRow` and `band1H` parts; an inconsistent grid is repaired with
 * `import/table-degraded` so that the element always passes `check`.
 */
import { emuToPt } from "../../internal/units.ts";
import {
  attr,
  child,
  children,
  elements,
  is,
  textContent,
  type XmlNode,
} from "../../internal/xml/index.ts";
import {
  GRAPHIC_DATA,
  NS,
  boolAttr,
  clamp,
  fillElement,
  firstOf,
  intAttr,
  readCellText,
  readLine,
  readShapeFill,
  readStroke,
  type FeatureImporter,
  type ImportContext,
} from "../../import/contract.ts";
import type { Fill, Stroke } from "../../schema/common.ts";
import { LIMITS, PRECISION } from "../../schema/limits.ts";
import {
  TABLE_LIMITS,
  gridOwners,
  sameStroke,
  sharedEdges,
  type TableBorder,
  type TableCell,
  type TableElement,
} from "./schema.ts";

type NewTable = Omit<TableElement, "id">;
type Side = keyof TableBorder;
type Report = (message: string, data?: Record<string, unknown>) => void;

/** Border of a table without a style definition in the file (features/table.md). */
const MISSING_STYLE_BORDER: Stroke = { color: "#000000", width: 1 };
const SIDES = ["l", "t", "r", "b"] as const;
const CELL_LINES = { l: "lnL", t: "lnT", r: "lnR", b: "lnB" } as const satisfies Record<
  Side,
  string
>;
/** Side of the probe box that measures the scale of the enclosing groups, in points. */
const SCALE_PROBE = 100_000;
const COLOR_CHOICES = ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"];

function tableOf(node: XmlNode): XmlNode | undefined {
  const graphic = child(node, NS.a, "graphic");
  const data = graphic === undefined ? undefined : child(graphic, NS.a, "graphicData");
  if (data === undefined || attr(data, "uri") !== GRAPHIC_DATA.table) return undefined;
  return child(data, NS.a, "tbl");
}

/**
 * Grid lengths in points, scaled by the enclosing groups (`scale`): at least 0.01, at most
 * the extent limit.
 */
function lengths(
  values: readonly (number | undefined)[],
  scale: number,
  field: string,
  context: ImportContext,
): number[] {
  return values.map((emu, i) => {
    const raw = emu === undefined ? 0 : emuToPt(Math.round(emu * scale));
    const value = clamp(raw, PRECISION.hundredths, LIMITS.extent.max);
    if (value.clamped) {
      context.diagnostics.add("import/value-clamped", "Table grid length clamped.", {
        data: { field: `${field}.${i}`, value: raw },
      });
    }
    return value.value;
  });
}

/** What occupies a grid position after the merges are resolved. */
type Position =
  | { kind: "cell"; tc: XmlNode | undefined; colSpan: number; rowSpan: number }
  | { kind: "covered" }
  | { kind: "empty" };

/** Whether a cell holds characters: a run, a field or a line break. */
function hasCellText(tc: XmlNode | undefined): boolean {
  const body = tc === undefined ? undefined : child(tc, NS.a, "txBody");
  return (body === undefined ? [] : children(body, NS.a, "p")).some((p) =>
    elements(p).some((c) => is(c, NS.a, "r") || is(c, NS.a, "fld") || is(c, NS.a, "br")),
  );
}

/**
 * Resolves `gridSpan`, `rowSpan`, `hMerge` and `vMerge` in reading order: a merge whose
 * rectangle leaves the grid or meets an earlier one is cancelled, and the positions it
 * would cover become empty cells. A merge that would hide the text of a covered cell
 * without a merge marker is cancelled too, and its positions keep their own cells. A merge
 * marker without a merge to belong to is read as an ordinary cell. Each checked rectangle
 * is paced by its area.
 */
async function resolveMerges(
  grid: (XmlNode | undefined)[][],
  report: Report,
  context: ImportContext,
): Promise<Position[][]> {
  const rows = grid.length;
  const columns = grid[0]?.length ?? 0;
  const positions: (Position | undefined)[][] = grid.map((line) => line.map(() => undefined));
  for (const [r, line] of grid.entries()) {
    for (const [c, tc] of line.entries()) {
      const row = positions[r] as (Position | undefined)[];
      if (row[c] !== undefined) continue;
      const colSpan = Math.max(intAttr(tc, "gridSpan") ?? 1, 1);
      const rowSpan = Math.max(intAttr(tc, "rowSpan") ?? 1, 1);
      if (boolAttr(tc, "hMerge") === true || boolAttr(tc, "vMerge") === true) {
        report("A merge marker outside a merged cell is read as a cell.", { reason: "merge" });
      }
      if (colSpan === 1 && rowSpan === 1) {
        row[c] = { kind: "cell", tc, colSpan: 1, rowSpan: 1 };
        continue;
      }
      const inside = c + colSpan <= columns && r + rowSpan <= rows;
      await context.pace(Math.min(colSpan, columns) * Math.min(rowSpan, rows));
      const free =
        inside &&
        positions
          .slice(r, r + rowSpan)
          .every((line) => line.slice(c, c + colSpan).every((p) => p === undefined));
      const hides =
        free &&
        grid.slice(r, r + rowSpan).some((line, dr) =>
          line.slice(c, c + colSpan).some((covered, dc) => {
            if (dr === 0 && dc === 0) return false;
            const marked =
              boolAttr(covered, "hMerge") === true || boolAttr(covered, "vMerge") === true;
            return !marked && hasCellText(covered);
          }),
        );
      if (hides) {
        report("A merge over cells with text and no merge marker is cancelled.", {
          reason: "merge",
        });
        row[c] = { kind: "cell", tc, colSpan: 1, rowSpan: 1 };
        continue;
      }
      if (!free) {
        report("A merge outside the grid or across another one is cancelled.", {
          reason: "merge",
        });
      }
      for (let rr = r; rr < Math.min(r + rowSpan, rows); rr++) {
        for (let cc = c; cc < Math.min(c + colSpan, columns); cc++) {
          const line = positions[rr] as (Position | undefined)[];
          if (line[cc] === undefined) line[cc] = free ? { kind: "covered" } : { kind: "empty" };
        }
      }
      row[c] = free
        ? { kind: "cell", tc, colSpan, rowSpan }
        : { kind: "cell", tc, colSpan: 1, rowSpan: 1 };
    }
  }
  return positions as Position[][];
}

/** The `wholeTbl`, `firstRow` or `band1H` part of a style and the rows it covers. */
interface StylePart {
  readonly node: XmlNode;
  readonly top: number;
  readonly bottom: number;
}

/** Style parts that apply to a cell starting in row `r`, nearest first. */
function partsFor(
  style: XmlNode | undefined,
  flags: { firstRow: boolean; bandRow: boolean },
  r: number,
  rows: number,
): StylePart[] {
  if (style === undefined) return [];
  const parts: StylePart[] = [];
  const add = (local: string, top: number, bottom: number) => {
    const node = child(style, NS.a, local);
    if (node !== undefined) parts.push({ node, top, bottom });
  };
  if (flags.firstRow && r === 0) add("firstRow", 0, 0);
  const first = flags.firstRow ? 1 : 0;
  if (flags.bandRow && r >= first && (r - first) % 2 === 0) add("band1H", r, r);
  add("wholeTbl", 0, rows - 1);
  return parts;
}

/** A paragraph-level source with the run defaults of a part's `a:tcTxStyle`, if any. */
function textSource(part: StylePart): XmlNode | undefined {
  const style = child(part.node, NS.a, "tcTxStyle");
  if (style === undefined) return undefined;
  const runAttrs: Record<string, string> = { "xmlns:a": NS.a };
  const bold = attr(style, "b");
  if (bold === "on" || bold === "off") runAttrs.b = bold === "on" ? "1" : "0";
  const color = firstOf(style, NS.a, COLOR_CHOICES);
  if (runAttrs.b === undefined && color === undefined) return undefined;
  const fill: XmlNode[] =
    color === undefined
      ? []
      : [{ name: "a:solidFill", attrs: { "xmlns:a": NS.a }, children: [color] }];
  return {
    name: "a:lvl1pPr",
    attrs: { "xmlns:a": NS.a },
    children: [{ name: "a:defRPr", attrs: runAttrs, children: fill }],
  };
}

function tcStyle(part: StylePart): XmlNode | undefined {
  return child(part.node, NS.a, "tcStyle");
}

/** Fill of the nearest part that has one (`a:fill` or `a:fillRef`); undefined for none. */
function styleFill(parts: readonly StylePart[], context: ImportContext): Fill | undefined {
  for (const part of parts) {
    const style = tcStyle(part);
    if (style === undefined) continue;
    const fill = child(style, NS.a, "fill");
    if (fill !== undefined) return readShapeFill([fill], undefined, context);
    if (child(style, NS.a, "fillRef") !== undefined) return readShapeFill([], style, context);
  }
  return undefined;
}

/**
 * Border of one side of a cell from the nearest part whose `a:tcBdr` sets that edge. The
 * bottom edge of the header row is also the top edge of the row below it, and the header
 * part takes precedence there (`header`: the `firstRow` part when the cell is right below).
 */
function styleBorder(
  parts: readonly StylePart[],
  side: Side,
  cell: { r: number; c: number; rowSpan: number; colSpan: number },
  size: { rows: number; columns: number },
  header: XmlNode | undefined,
  context: ImportContext,
): Stroke | undefined {
  const headerStyle = header === undefined ? undefined : child(header, NS.a, "tcStyle");
  const headerBorders = headerStyle === undefined ? undefined : child(headerStyle, NS.a, "tcBdr");
  const headerLine = headerBorders === undefined ? undefined : child(headerBorders, NS.a, "bottom");
  if (side === "t" && headerLine !== undefined)
    return readStroke([headerLine], headerLine, context);
  for (const part of parts) {
    const style = tcStyle(part);
    const borders = style === undefined ? undefined : child(style, NS.a, "tcBdr");
    if (borders === undefined) continue;
    const last = { r: cell.r + cell.rowSpan - 1, c: cell.c + cell.colSpan - 1 };
    const edge = {
      l: cell.c === 0 ? "left" : "insideV",
      r: last.c >= size.columns - 1 ? "right" : "insideV",
      t: cell.r <= part.top ? "top" : "insideH",
      b: last.r >= part.bottom ? "bottom" : "insideH",
    }[side];
    const line = child(borders, NS.a, edge);
    if (line !== undefined) return readStroke([line], line, context);
  }
  return undefined;
}

/** Diagonal lines and 3D of a cell are dropped (features/table.md). */
function reportDropped(tcPr: XmlNode | undefined, report: Report): void {
  if (tcPr === undefined) return;
  const diagonal = ["lnTlToBr", "lnBlToTr"].some((local) => {
    const line = child(tcPr, NS.a, local);
    return line !== undefined && !is(fillElement(line) ?? line, NS.a, "noFill");
  });
  if (diagonal || child(tcPr, NS.a, "cell3D") !== undefined) {
    report("Diagonal borders and cell effects dropped.", { reason: "effects" });
  }
}

/**
 * Shared borders set differently by two neighbours take the value of the right or
 * bottom cell. A cell with several neighbours on one side keeps no border there if they
 * still disagree after that.
 */
function reconcileBorders(table: NewTable): void {
  const owners = gridOwners(table);
  if (owners === undefined) return;
  const cellAt = ([r, c]: [number, number]) => table.rows[r]?.cells[c] ?? undefined;
  for (const pass of ["take", "drop"] as const) {
    sharedEdges(owners, (first, second, side) => {
      const a = cellAt(first);
      const b = cellAt(second);
      const theirs = b?.border?.[side === "r" ? "l" : "t"];
      const mine = a?.border?.[side];
      if (a?.border === undefined || mine === undefined || theirs === undefined) return;
      if (sameStroke(mine, theirs)) return;
      if (pass === "take") a.border[side] = { ...theirs };
      else delete a.border[side];
      if (Object.keys(a.border).length === 0) delete a.border;
    });
  }
}

export const tableImporter: FeatureImporter = {
  matches(node) {
    if (!is(node, NS.p, "graphicFrame")) return false;
    const graphic = child(node, NS.a, "graphic");
    const data = graphic === undefined ? undefined : child(graphic, NS.a, "graphicData");
    return data !== undefined && attr(data, "uri") === GRAPHIC_DATA.table;
  },

  async read(node, context) {
    const report: Report = (message, data) =>
      context.diagnostics.add("import/table-degraded", message, data === undefined ? {} : { data });
    const dropped = (reason: string, data: Record<string, unknown> = {}) => {
      context.diagnostics.add("import/element-dropped", "Table dropped.", {
        data: { kind: "table", reason, ...data },
      });
      return [];
    };
    const tbl = tableOf(node);
    const grid = tbl === undefined ? undefined : child(tbl, NS.a, "tblGrid");
    const gridCols = grid === undefined ? [] : children(grid, NS.a, "gridCol");
    const trs = tbl === undefined ? [] : children(tbl, NS.a, "tr");
    if (gridCols.length > TABLE_LIMITS.columns || trs.length > TABLE_LIMITS.rows) {
      return dropped("size", { columns: gridCols.length, rows: trs.length });
    }
    if (gridCols.length === 0 || trs.length === 0) return dropped("empty");
    // Charged before any cell is built: padding makes a tiny part expand (08-security.md).
    context.chargeGridCells(gridCols.length * trs.length);
    const box = context.box(node);
    if (box === undefined) return dropped("geometry");
    if (box.rotation !== 0 || box.flipH || box.flipV) {
      report("Rotation and flips of a table are ignored.", { reason: "transform" });
    }

    // A scaled group scales the grid as well as the frame; outside groups the scale is 1.
    const probe = context.place({
      x: 0,
      y: 0,
      w: SCALE_PROBE,
      h: SCALE_PROBE,
      rotation: 0,
      flipH: false,
      flipV: false,
    });
    const columns = lengths(
      gridCols.map((col) => intAttr(col, "w")),
      probe.w / SCALE_PROBE,
      "columns",
      context,
    );
    const heights = lengths(
      trs.map((tr) => intAttr(tr, "h")),
      probe.h / SCALE_PROBE,
      "rows",
      context,
    );
    const cellNodes = trs.map((tr) => {
      const tcs = children(tr, NS.a, "tc");
      if (tcs.length !== columns.length) {
        report("A row with another number of cells than columns is padded or cut.", {
          reason: "grid",
        });
      }
      return columns.map((_, c) => tcs[c]);
    });

    const tblPr = child(tbl as XmlNode, NS.a, "tblPr");
    const styleIdNode = tblPr === undefined ? undefined : child(tblPr, NS.a, "tableStyleId");
    const styleId = styleIdNode === undefined ? "" : textContent(styleIdNode).trim();
    const style = styleId === "" ? undefined : await context.tableStyle(styleId);
    if (styleId !== "") {
      report(
        style === undefined
          ? "Table style is not defined in the file; built-in borders are used."
          : "Table style applied partially.",
        { reason: "style", style: styleId.slice(0, 100) },
      );
    }
    const missingStyle = styleId !== "" && style === undefined;
    const flags = {
      firstRow: boolAttr(tblPr, "firstRow") === true,
      bandRow: boolAttr(tblPr, "bandRow") === true,
    };
    if (
      tblPr !== undefined &&
      ["effectLst", "effectDag"].some((e) => {
        const effects = child(tblPr, NS.a, e);
        return effects !== undefined && elements(effects).length > 0;
      })
    ) {
      report("Diagonal borders and cell effects dropped.", { reason: "effects" });
    }

    const size = { rows: trs.length, columns: columns.length };
    const header = (r: number) =>
      style !== undefined && flags.firstRow && r === 1 ? child(style, NS.a, "firstRow") : undefined;
    const positions = await resolveMerges(cellNodes, report, context);
    const rows: NewTable["rows"] = [];
    for (const [r, line] of positions.entries()) {
      const cells: (TableCell | null)[] = [];
      for (const [c, position] of line.entries()) {
        await context.pace();
        if (position.kind === "covered") {
          cells.push(null);
          continue;
        }
        // A padded position and one freed by a cancelled merge are empty cells that still
        // take the style of their place.
        const { tc, colSpan, rowSpan } =
          position.kind === "empty" ? { tc: undefined, colSpan: 1, rowSpan: 1 } : position;
        const tcPr = tc === undefined ? undefined : child(tc, NS.a, "tcPr");
        reportDropped(tcPr, report);
        const parts = partsFor(style, flags, r, size.rows);
        const value: TableCell = {};
        const text =
          tc === undefined
            ? undefined
            : await readCellText(
                tc,
                node,
                parts.map(textSource).filter((s): s is XmlNode => s !== undefined),
                context,
              );
        if (text !== undefined) value.text = text;
        const fill =
          fillElement(tcPr) !== undefined
            ? readShapeFill([tcPr], undefined, context)
            : styleFill(parts, context);
        if (fill !== undefined) value.fill = fill;
        const border: TableBorder = {};
        for (const side of SIDES) {
          const own = tcPr === undefined ? undefined : child(tcPr, NS.a, CELL_LINES[side]);
          const stroke =
            own !== undefined
              ? readLine(own, context)
              : missingStyle
                ? MISSING_STYLE_BORDER
                : styleBorder(parts, side, { r, c, rowSpan, colSpan }, size, header(r), context);
          if (stroke !== undefined) border[side] = { ...stroke };
        }
        if (Object.keys(border).length > 0) value.border = border;
        if (colSpan > 1) value.colSpan = colSpan;
        if (rowSpan > 1) value.rowSpan = rowSpan;
        cells.push(value);
      }
      rows.push({ height: heights[r] as number, cells });
    }

    // The frame follows the grid: w and h are the sums (features/table.md).
    const sum = (values: readonly number[]) =>
      values.reduce((s, v) => s + Math.round(v * 100), 0) / 100;
    const table: NewTable = {
      type: "table",
      x: box.x,
      y: box.y,
      w: sum(columns),
      h: sum(heights),
      columns,
      rows,
    };
    reconcileBorders(table);
    return [table];
  },
};
