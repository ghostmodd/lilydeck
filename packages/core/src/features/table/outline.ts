import { runsToMarkdown } from "../../internal/inline_markdown/serialize.ts";
import type { FeatureOutliner } from "../contract.ts";
import type { TableElement } from "./schema.ts";

/**
 * Value of a table (04-semantic.md, "Значения слотов"): cells as inline Markdown, where
 * `\n` is a line break. The outline never sets `headerRow`: the projection does not know
 * whether the first row was a header.
 */
export interface TableValue {
  readonly rows: string[][];
  readonly headerRow?: boolean;
}

export interface TableOutline {
  readonly id: string;
  readonly type: "table";
  readonly table: TableValue;
}

/** Every row, one string per column; a covered position and a cell without text are "". */
export const tableOutliner: FeatureOutliner<TableElement, TableOutline> = {
  outline(element) {
    return {
      id: element.id,
      type: "table",
      table: {
        rows: element.rows.map((row) =>
          row.cells.map(
            (cell) => cell?.text?.paragraphs.map((p) => runsToMarkdown(p.runs)).join("\n") ?? "",
          ),
        ),
      },
    };
  },
};
