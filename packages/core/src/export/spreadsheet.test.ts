import { describe, expect, it } from "vitest";
import { partText, partXml, readPackage } from "../../test/support/pptx.ts";
import { attr, children } from "../internal/xml/index.ts";
import { NS } from "../internal/ooxml/vocabulary.ts";
import { columnName, sheetRange, workbook } from "./spreadsheet.ts";

describe("export: minimal SpreadsheetML workbook (decisions.md I130)", () => {
  it("export workbook: column names and sheet ranges", () => {
    expect([0, 1, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual([
      "A",
      "B",
      "Z",
      "AA",
      "AZ",
      "BA",
      "ZZ",
      "AAA",
    ]);
    expect(sheetRange(1, 1)).toBe("Sheet1!$B$1");
    expect(sheetRange(0, 2, 5)).toBe("Sheet1!$A$2:$A$5");
  });

  it("export workbook: parts, relationships and cells; strings inline, gaps empty", async () => {
    const bytes = workbook([
      [null, " name & <b> ", "x"],
      ["Q1", 1.5, null],
      ["Q2", -3, 1e21],
    ]);
    const parts = await readPackage(bytes);
    expect([...parts.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/worksheets/sheet1.xml",
    ]);
    for (const name of parts.keys()) partXml(parts, name);
    const sheet = partXml(parts, "xl/worksheets/sheet1.xml");
    const data = children(sheet, NS.spreadsheet, "sheetData")[0]!;
    const cells = children(data, NS.spreadsheet, "row").flatMap((row) =>
      children(row, NS.spreadsheet, "c").map((c) => attr(c, "r")),
    );
    expect(cells).toEqual(["B1", "C1", "A2", "B2", "A3", "B3", "C3"]);
    const xml = partText(parts, "xl/worksheets/sheet1.xml");
    expect(xml).toContain(
      '<c r="B1" t="inlineStr"><is><t xml:space="preserve"> name &amp; &lt;b&gt; </t></is></c>',
    );
    expect(xml).toContain('<c r="B2"><v>1.5</v></c>');
    expect(xml).toContain('<c r="C3"><v>1e+21</v></c>');
    expect(partText(parts, "xl/workbook.xml")).toContain(
      '<sheet name="Sheet1" sheetId="1" r:id="rId1"/>',
    );
  });

  it("export workbook: equal rows give equal bytes", () => {
    const rows = [
      [null, "a"],
      ["x", 1],
    ];
    expect(workbook(rows)).toEqual(workbook(structuredClone(rows)));
  });
});
