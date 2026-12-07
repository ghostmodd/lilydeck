/**
 * Minimal SpreadsheetML workbook (features/chart.md, "Экспорт"; decisions.md I130): the
 * embedded workbook of a chart. One sheet `Sheet1`, inline strings, no styles and no shared
 * strings. Built with the internal XML and zip writers, so equal rows give equal bytes.
 * Features reach it through `contract.ts`.
 */
import { CONTENT_TYPE, NS, RELATIONSHIP_TYPE } from "../internal/ooxml/vocabulary.ts";
import { el, text, xmlDocument, type XmlFragment } from "../internal/xml/index.ts";
import { writeZip } from "../internal/zip/index.ts";

/** A cell: text, a number, or empty. */
export type SheetCell = string | number | null;

/** The only sheet of the workbook; chart formulas refer to it. */
export const SHEET_NAME = "Sheet1";

/** Column letters of a 0-based column index: 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Absolute reference `Sheet1!$B$2` or range `Sheet1!$B$2:$B$5` (0-based column, 1-based rows). */
export function sheetRange(column: number, firstRow: number, lastRow = firstRow): string {
  const cell = (row: number) => `$${columnName(column)}$${row}`;
  return `${SHEET_NAME}!${cell(firstRow)}${lastRow === firstRow ? "" : `:${cell(lastRow)}`}`;
}

const utf8 = new TextEncoder();

function cell(value: SheetCell, column: number, row: number): XmlFragment | false {
  const r = `${columnName(column)}${row}`;
  if (value === null) return false;
  if (typeof value === "number") return el("c", { r }, [el("v", {}, [text(String(value))])]);
  return el("c", { r, t: "inlineStr" }, [
    el("is", {}, [el("t", { "xml:space": "preserve" }, [text(value)])]),
  ]);
}

/** The `.xlsx` bytes of one sheet whose rows start at A1. */
export function workbook(rows: readonly (readonly SheetCell[])[]): Uint8Array {
  const sheet = el("worksheet", { xmlns: NS.spreadsheet }, [
    el(
      "sheetData",
      {},
      rows.map((cells, i) =>
        el(
          "row",
          { r: i + 1 },
          cells.map((value, column) => cell(value, column, i + 1)),
        ),
      ),
    ),
  ]);
  const parts: [string, XmlFragment][] = [
    [
      "[Content_Types].xml",
      el("Types", { xmlns: NS.contentTypes }, [
        el("Default", { Extension: "rels", ContentType: CONTENT_TYPE.relationships }),
        el("Default", { Extension: "xml", ContentType: CONTENT_TYPE.xml }),
        el("Override", { PartName: "/xl/workbook.xml", ContentType: CONTENT_TYPE.workbook }),
        el("Override", {
          PartName: "/xl/worksheets/sheet1.xml",
          ContentType: CONTENT_TYPE.worksheet,
        }),
      ]),
    ],
    [
      "_rels/.rels",
      el("Relationships", { xmlns: NS.relationships }, [
        el("Relationship", {
          Id: "rId1",
          Type: RELATIONSHIP_TYPE.officeDocument,
          Target: "xl/workbook.xml",
        }),
      ]),
    ],
    [
      "xl/workbook.xml",
      el("workbook", { xmlns: NS.spreadsheet, "xmlns:r": NS.r }, [
        el("sheets", {}, [el("sheet", { name: SHEET_NAME, sheetId: 1, "r:id": "rId1" })]),
      ]),
    ],
    [
      "xl/_rels/workbook.xml.rels",
      el("Relationships", { xmlns: NS.relationships }, [
        el("Relationship", {
          Id: "rId1",
          Type: RELATIONSHIP_TYPE.worksheet,
          Target: "worksheets/sheet1.xml",
        }),
      ]),
    ],
    ["xl/worksheets/sheet1.xml", sheet],
  ];
  return writeZip(
    parts.map(([name, xml]) => ({ name, data: utf8.encode(xmlDocument(xml)), compress: true })),
  );
}
