import { runsToMarkdown } from "../../internal/inline_markdown/serialize.ts";
import { plainText } from "../../internal/text/plain.ts";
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
  /** One place per cell with text, row by row. */
  texts(element) {
    return element.rows.flatMap((row, r) =>
      row.cells.flatMap((cell, c) =>
        cell?.text === undefined
          ? []
          : [{ path: `/rows/${r}/cells/${c}/text`, text: plainText(cell.text) }],
      ),
    );
  },
};
