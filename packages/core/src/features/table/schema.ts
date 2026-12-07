import { z } from "zod";
import { diagnostic } from "../../diagnostics/result.ts";
import { appendPointer } from "../../diagnostics/pointer.ts";
import type { Diagnostic } from "../../diagnostics/types.ts";
import { FillSchema, StrokeSchema, elementBaseShape, type Stroke } from "../../schema/common.ts";
import { LIMITS } from "../../schema/limits.ts";
import { withDefault } from "../../schema/meta.ts";
import { pt } from "../../schema/primitives.ts";
import { TextBodySchema } from "../../schema/text.ts";
import type { CheckContext, FeatureSchema } from "../contract.ts";

/** Grid size limits (features/table.md, "Правила валидации"). */
export const TABLE_LIMITS = { columns: 50, rows: 200 } as const;

/**
 * Lengths of the grid. Only the upper bound and the precision are structural: a width or
 * height that is not greater than zero is a grid rule, `schema/table-grid` (see `check`).
 */
const GridLength = pt({ max: LIMITS.extent.max });

/**
 * `colSpan`, `rowSpan`: integers ≥ 1 by the grid rules in `check` (so a violation is
 * `schema/table-grid`), absent means 1. The JSON Schema states the rule as metadata.
 */
const Span = () => withDefault(z.number().meta({ type: "integer", minimum: 1 }), 1);

export const TableBorderSchema = z.strictObject({
  l: StrokeSchema.exactOptional(),
  t: StrokeSchema.exactOptional(),
  r: StrokeSchema.exactOptional(),
  b: StrokeSchema.exactOptional(),
});

export const TableCellSchema = z.strictObject({
  text: TextBodySchema.exactOptional(),
  fill: FillSchema.exactOptional(),
  border: TableBorderSchema.exactOptional(),
  colSpan: Span(),
  rowSpan: Span(),
});

export const TableRowSchema = z.strictObject({
  height: GridLength,
  /** One position per column; `null` is a position covered by a merged cell. */
  cells: z.array(TableCellSchema.nullable()).meta({ maxItems: TABLE_LIMITS.columns }),
});

/** No `Transform`: a table is never rotated or mirrored. */
export const TableElementSchema = z.strictObject({
  type: z.literal("table"),
  ...elementBaseShape,
  /** Column widths, left to right. */
  columns: z.array(GridLength).meta({ minItems: 1, maxItems: TABLE_LIMITS.columns }),
  rows: z.array(TableRowSchema).meta({ minItems: 1, maxItems: TABLE_LIMITS.rows }),
});

export type TableElement = z.infer<typeof TableElementSchema>;
export type TableRow = z.infer<typeof TableRowSchema>;
export type TableCell = z.infer<typeof TableCellSchema>;
export type TableBorder = z.infer<typeof TableBorderSchema>;

/** Hundredths of a point, the unit in which the grid sums are compared. */
const hundredths = (value: number) => Math.round(value * 100);

/** Whether two strokes are the same value (an absent opacity is 1). */
export function sameStroke(a: Stroke, b: Stroke): boolean {
  return a.color === b.color && a.width === b.width && (a.opacity ?? 1) === (b.opacity ?? 1);
}

/**
 * Owner of every grid position: the `[row, column]` of the cell whose rectangle covers
 * it. Undefined when the grid breaks a merge rule; `report` gets each violation with the
 * path segments below the element. Positions are taken as `columns` per row.
 */
export function gridOwners(
  table: Pick<TableElement, "columns" | "rows">,
  report?: (message: string, ...path: (string | number)[]) => void,
): [number, number][][] | undefined {
  const columns = table.columns.length;
  const owners = table.rows.map(() => Array<[number, number] | undefined>(columns));
  let valid = true;
  const fail = (message: string, ...path: (string | number)[]) => {
    valid = false;
    report?.(message, ...path);
  };
  table.rows.forEach((row, r) => {
    row.cells.forEach((cell, c) => {
      // A cell inside an earlier merge is already reported by that merge.
      if (cell === null || owners[r]?.[c] !== undefined) return;
      const spans = { colSpan: cell.colSpan ?? 1, rowSpan: cell.rowSpan ?? 1 };
      for (const [field, value] of Object.entries(spans)) {
        if (!Number.isInteger(value) || value < 1) {
          fail(`${field} must be an integer of at least 1.`, "rows", r, "cells", c, field);
        }
      }
      const width = Number.isInteger(spans.colSpan) ? Math.max(spans.colSpan, 1) : 1;
      const height = Number.isInteger(spans.rowSpan) ? Math.max(spans.rowSpan, 1) : 1;
      if (c + width > columns || r + height > table.rows.length) {
        fail("The merged cell extends beyond the grid.", "rows", r, "cells", c);
      }
      for (let rr = r; rr < Math.min(r + height, table.rows.length); rr++) {
        for (let cc = c; cc < Math.min(c + width, columns); cc++) {
          const line = owners[rr] as ([number, number] | undefined)[];
          if (line[cc] !== undefined) {
            fail("Two merged cells overlap.", "rows", rr, "cells", cc);
            continue;
          }
          line[cc] = [r, c];
          if ((rr !== r || cc !== c) && table.rows[rr]?.cells[cc] !== null) {
            fail("A position covered by a merged cell must be null.", "rows", rr, "cells", cc);
          }
        }
      }
    });
  });
  owners.forEach((line, r) => {
    for (let c = 0; c < columns; c++) {
      if (line[c] === undefined) {
        fail("A null position is not covered by any merged cell.", "rows", r, "cells", c);
      }
    }
  });
  return valid ? (owners as [number, number][][]) : undefined;
}

/**
 * Edges shared by two different cells: for each position, its right and bottom
 * neighbours with another owner. `side` is the side of `first` (`r` or `b`); the other
 * cell's side is the opposite (`l` or `t`). Each pair of cells and side is visited once.
 */
export function sharedEdges(
  owners: readonly (readonly [number, number])[][],
  visit: (first: [number, number], second: [number, number], side: "r" | "b") => void,
): void {
  const seen = new Set<string>();
  owners.forEach((line, r) => {
    line.forEach((owner, c) => {
      const neighbours = [
        [owners[r]?.[c + 1], "r"],
        [owners[r + 1]?.[c], "b"],
      ] as const;
      for (const [other, side] of neighbours) {
        if (other === undefined || (other[0] === owner[0] && other[1] === owner[1])) continue;
        const key = `${owner[0]} ${owner[1]} ${other[0]} ${other[1]} ${side}`;
        if (seen.has(key)) continue;
        seen.add(key);
        visit([owner[0], owner[1]], [other[0], other[1]], side);
      }
    });
  });
}

function check(element: TableElement, context: CheckContext): Diagnostic[] {
  const found: Diagnostic[] = [];
  const report = (message: string, ...path: (string | number)[]) =>
    found.push(
      diagnostic("schema/table-grid", message, { path: appendPointer(context.path, ...path) }),
    );
  const { columns, rows } = element;

  if (columns.length < 1 || columns.length > TABLE_LIMITS.columns) {
    report(`A table has 1 to ${TABLE_LIMITS.columns} columns.`, "columns");
  }
  if (rows.length < 1 || rows.length > TABLE_LIMITS.rows) {
    report(`A table has 1 to ${TABLE_LIMITS.rows} rows.`, "rows");
  }
  columns.forEach((width, c) => {
    if (width <= 0) report("Column width must be greater than 0.", "columns", c);
  });
  rows.forEach((row, r) => {
    if (row.height <= 0) report("Row height must be greater than 0.", "rows", r, "height");
  });
  const sum = (values: readonly number[]) => values.reduce((s, v) => s + hundredths(v), 0);
  if (sum(columns) !== hundredths(element.w)) {
    report("The column widths must add up to w.", "w");
  }
  if (sum(rows.map((row) => row.height)) !== hundredths(element.h)) {
    report("The row heights must add up to h.", "h");
  }
  rows.forEach((row, r) =>
    row.cells.forEach((cell, c) => {
      if (cell?.text?.wrap !== undefined) {
        report("A cell text has no wrap.", "rows", r, "cells", c, "text", "wrap");
      }
    }),
  );

  // Merges and borders need a regular grid of a sane size.
  const regular = rows.every((row, r) => {
    if (row.cells.length === columns.length) return true;
    report("A row has one position per column.", "rows", r, "cells");
    return false;
  });
  if (
    !regular ||
    columns.length < 1 ||
    columns.length > TABLE_LIMITS.columns ||
    rows.length > TABLE_LIMITS.rows
  ) {
    return found;
  }
  const owners = gridOwners(element, report);
  if (owners === undefined) return found;
  sharedEdges(owners, (first, second, side) => {
    const a = rows[first[0]]?.cells[first[1]]?.border?.[side];
    const opposite = side === "r" ? "l" : "t";
    const b = rows[second[0]]?.cells[second[1]]?.border?.[opposite];
    if (a !== undefined && b !== undefined && !sameStroke(a, b)) {
      report(
        "Neighbouring cells set their shared border differently.",
        "rows",
        second[0],
        "cells",
        second[1],
        "border",
        opposite,
      );
    }
  });
  return found;
}

export const tableFeature = {
  type: "table",
  schema: TableElementSchema,
  check,
} satisfies FeatureSchema<typeof TableElementSchema>;
