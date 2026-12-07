/**
 * features/table.md, "Импорт": one hand-made pptx per row of the import table, and the
 * criterion of the PowerPoint default table style.
 */
import { describe, expect, it } from "vitest";
import type { Element } from "../../src/features/index.ts";
import type { TableCell, TableElement } from "../../src/features/table/schema.ts";
import * as contract from "../../src/import/contract.ts";
import { DEFAULT_IMPORT_LIMITS } from "../../src/import/index.ts";
import {
  REL_TYPES,
  buildPptx,
  escapeText,
  graphicFrame,
  grpSp,
  importError,
  importOk,
  importTree,
  pt,
  solid,
  xfrm,
  type Box,
  type PptxSpec,
} from "../support/pptx_builder.ts";

const URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
const E0 = "/slides/0/elements/0";
const TABLE_STYLES_REL = REL_TYPES.slide.replace(/slide$/, "tableStyles");
const TABLE_STYLES_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml";
/** Medium Style 2 – Accent 1, the style PowerPoint gives a new table. */
const DEFAULT_STYLE_ID = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";

function table(element: Element | undefined): TableElement {
  if (element?.type !== "table") throw new Error(`not a table: ${JSON.stringify(element)}`);
  return element;
}

/** A cell: `a:tc` attributes, text (one run, or the bare paragraph of an empty cell), `a:tcPr` content. */
function tc(text = "", tcPr = "", attrs = ""): string {
  const paragraph =
    text === ""
      ? "<a:p/>"
      : `<a:p><a:r><a:rPr lang="en-US"/><a:t>${escapeText(text)}</a:t></a:r></a:p>`;
  return (
    `<a:tc${attrs === "" ? "" : ` ${attrs}`}><a:txBody><a:bodyPr/><a:lstStyle/>${paragraph}</a:txBody>` +
    (tcPr === "" ? "" : `<a:tcPr${tcPr.startsWith(" ") ? tcPr : `>${tcPr}`}</a:tcPr>`) +
    "</a:tc>"
  );
}

interface TableSpec {
  /** Column widths in points. */
  readonly columns?: readonly number[];
  /** Row heights in points and the `a:tc` elements of each row. */
  readonly rows: readonly { readonly h?: number; readonly cells: readonly string[] }[];
  /** `a:tblPr` attributes and content. */
  readonly tblPrAttrs?: string;
  readonly tblPr?: string;
  readonly box?: Box;
}

/** `p:graphicFrame` with an `a:tbl`; columns 50 pt and rows 25 pt unless given. */
function frame(spec: TableSpec): string {
  const width = spec.rows[0]?.cells.length ?? 0;
  const columns = spec.columns ?? Array<number>(width).fill(50);
  const grid = columns.map((w) => `<a:gridCol w="${pt(w)}"/>`).join("");
  const rows = spec.rows
    .map((row) => `<a:tr h="${pt(row.h ?? 25)}">${row.cells.join("")}</a:tr>`)
    .join("");
  const box = spec.box ?? {
    x: 10,
    y: 20,
    w: columns.reduce((s, v) => s + v, 0),
    h: spec.rows.reduce((s, r) => s + (r.h ?? 25), 0),
  };
  return (
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table 3"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
    `${xfrm(box, "p:xfrm")}<a:graphic><a:graphicData uri="${URI}"><a:tbl>` +
    `<a:tblPr ${spec.tblPrAttrs ?? ""}>${spec.tblPr ?? ""}</a:tblPr><a:tblGrid>${grid}</a:tblGrid>${rows}` +
    "</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"
  );
}

/** Explicit border line of a cell: `a:lnL`, `a:lnR`, `a:lnT` or `a:lnB`. */
const line = (tag: string, hex: string, widthPt = 1) =>
  `<a:${tag} w="${pt(widthPt)}">${solid(hex)}</a:${tag}>`;
const noLine = (tag: string) => `<a:${tag}><a:noFill/></a:${tag}>`;

/** The package parts that carry a table styles part with `styles` (inner XML of `a:tblStyleLst`). */
function withStyles(styles: string): Partial<PptxSpec> {
  return {
    presentationRels: [{ id: "rIdTS", type: TABLE_STYLES_REL, target: "tableStyles.xml" }],
    parts: [
      {
        name: "ppt/tableStyles.xml",
        contentType: TABLE_STYLES_TYPE,
        data:
          '<?xml version="1.0" encoding="UTF-8"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
          `def="${DEFAULT_STYLE_ID}">${styles}</a:tblStyleLst>`,
      },
    ],
  };
}

const lt1Line = (w: number) =>
  `<a:ln w="${w}" cmpd="sng"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln>`;
const accentFill = (tint?: number) =>
  `<a:fill><a:solidFill><a:schemeClr val="accent1">${tint === undefined ? "" : `<a:tint val="${tint}"/>`}</a:schemeClr></a:solidFill></a:fill>`;
const textStyle = (color: string, bold = false) =>
  `<a:tcTxStyle${bold ? ' b="on"' : ""}><a:fontRef idx="minor"><a:prstClr val="black"/></a:fontRef><a:schemeClr val="${color}"/></a:tcTxStyle>`;

/** The definition PowerPoint writes into tableStyles.xml for Medium Style 2 – Accent 1. */
const MEDIUM_STYLE_2 =
  `<a:tblStyle styleId="${DEFAULT_STYLE_ID}" styleName="Medium Style 2 - Accent 1">` +
  `<a:wholeTbl>${textStyle("dk1")}<a:tcStyle><a:tcBdr>` +
  ["left", "right", "top", "bottom", "insideH", "insideV"]
    .map((edge) => `<a:${edge}>${lt1Line(12700)}</a:${edge}>`)
    .join("") +
  `</a:tcBdr>${accentFill(20000)}</a:tcStyle></a:wholeTbl>` +
  `<a:band1H><a:tcStyle><a:tcBdr/>${accentFill(40000)}</a:tcStyle></a:band1H>` +
  "<a:band2H><a:tcStyle><a:tcBdr/></a:tcStyle></a:band2H>" +
  `<a:band1V><a:tcStyle><a:tcBdr/>${accentFill(40000)}</a:tcStyle></a:band1V>` +
  "<a:band2V><a:tcStyle><a:tcBdr/></a:tcStyle></a:band2V>" +
  `<a:lastCol>${textStyle("lt1", true)}<a:tcStyle><a:tcBdr/>${accentFill()}</a:tcStyle></a:lastCol>` +
  `<a:firstCol>${textStyle("lt1", true)}<a:tcStyle><a:tcBdr/>${accentFill()}</a:tcStyle></a:firstCol>` +
  `<a:lastRow>${textStyle("lt1", true)}<a:tcStyle><a:tcBdr><a:top>${lt1Line(38100)}</a:top></a:tcBdr>${accentFill()}</a:tcStyle></a:lastRow>` +
  `<a:firstRow>${textStyle("lt1", true)}<a:tcStyle><a:tcBdr><a:bottom>${lt1Line(38100)}</a:bottom></a:tcBdr>${accentFill()}</a:tcStyle></a:firstRow>` +
  "</a:tblStyle>";

const styled = (flags: string, rows = 4) =>
  frame({
    tblPrAttrs: flags,
    tblPr: `<a:tableStyleId>${DEFAULT_STYLE_ID}</a:tableStyleId>`,
    rows: Array.from({ length: rows }, (_, r) => ({ cells: [tc(`r${r}a`), tc(`r${r}b`)] })),
  });

const plain = (cells = 2) => Array.from({ length: cells }, (_, i) => tc(`c${i}`));
const firstRun = (cell: TableCell | null | undefined) => cell?.text?.paragraphs[0]?.runs[0];

describe("table.md import: structure", () => {
  it("table import: a:tbl gives table with the grid, text, fill, borders and inset", async () => {
    const { elements, codes } = await importTree(
      frame({
        columns: [60, 40],
        rows: [
          {
            h: 30,
            cells: [
              tc(
                "A",
                ` marL="25400" marR="25400" marT="0" marB="0" anchor="ctr">${line("lnL", "FF0000", 2)}${noLine("lnR")}${solid("00FF00")}`,
              ),
              tc("", `${noLine("lnL")}<a:noFill/>`),
            ],
          },
        ],
      }),
    );
    expect(codes).toEqual([]);
    const result = table(elements[0]);
    expect(result).toMatchObject({ id: "e1", type: "table", x: 10, y: 20, w: 100, h: 30 });
    expect(result.columns).toEqual([60, 40]);
    expect(result.rows).toHaveLength(1);
    const [a, b] = result.rows[0]!.cells;
    expect(a).toEqual({
      text: {
        valign: "middle",
        inset: { l: 2, t: 0, r: 2, b: 0 },
        paragraphs: [{ runs: [{ text: "A", font: "Verdana", size: 18, color: "#000000" }] }],
      },
      fill: { color: "#00FF00" },
      border: { l: { color: "#FF0000", width: 2 } },
    });
    expect(b).toEqual({});
  });

  it("table import: merged cells give colSpan, rowSpan and null positions", async () => {
    const { elements, codes } = await importTree(
      frame({
        rows: [
          {
            cells: [tc("wide", "", 'gridSpan="2" rowSpan="2"'), tc("", "", 'hMerge="1"'), tc("c")],
          },
          {
            cells: [tc("", "", 'vMerge="1"'), tc("", "", 'hMerge="1" vMerge="1"'), tc("d")],
          },
          { cells: [tc("e"), tc("f", "", 'gridSpan="2"'), tc("", "", 'hMerge="1"')] },
        ],
      }),
    );
    expect(codes).toEqual([]);
    const shape = table(elements[0]).rows.map((row) =>
      row.cells.map((cell) => (cell === null ? null : `${cell.colSpan ?? 1}x${cell.rowSpan ?? 1}`)),
    );
    expect(shape).toEqual([
      ["2x2", null, "1x1"],
      [null, null, "1x1"],
      ["1x1", "2x1", null],
    ]);
  });

  it("table import: an empty cell of PowerPoint (a paragraph with end properties) keeps its text body", async () => {
    const { elements } = await importTree(
      frame({
        rows: [
          {
            cells: [
              '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" sz="1200"/></a:p></a:txBody><a:tcPr/></a:tc>',
            ],
          },
        ],
        columns: [50],
      }),
    );
    expect(firstRun(table(elements[0]).rows[0]!.cells[0])).toEqual({
      text: "",
      font: "Verdana",
      size: 12,
      color: "#000000",
    });
  });

  it("table import: the frame follows the grid when the sums of widths or heights differ", async () => {
    const { elements, codes } = await importTree(
      frame({
        columns: [30.5, 20.25],
        rows: [{ h: 12.75, cells: plain() }],
        box: { x: 5, y: 6, w: 300, h: 7 },
      }),
    );
    expect(codes).toEqual([]);
    expect(table(elements[0])).toMatchObject({ x: 5, y: 6, w: 50.75, h: 12.75 });
  });

  it("table import: a row with another number of cells is padded or cut with import/table-degraded", async () => {
    const { elements, codes } = await importTree(
      frame({
        columns: [50, 50],
        rows: [{ cells: [tc("only")] }, { cells: [tc("a"), tc("b"), tc("extra")] }],
      }),
    );
    expect(codes).toEqual([`import/table-degraded ${E0}`]);
    const rows = table(elements[0]).rows;
    expect(rows.map((r) => r.cells.length)).toEqual([2, 2]);
    expect(rows[0]!.cells[1]).toEqual({});
    expect(JSON.stringify(rows)).not.toContain("extra");
  });

  it("table import: a merge outside the grid is cancelled; covered positions become empty cells", async () => {
    const { elements, codes } = await importTree(
      frame({
        rows: [
          { cells: [tc("a"), tc("b", "", 'gridSpan="3"')] },
          { cells: [tc("c", "", 'rowSpan="5"'), tc("d")] },
        ],
      }),
    );
    expect(codes).toEqual([`import/table-degraded ${E0}`]);
    expect(
      table(elements[0]).rows.map((r) => r.cells.map((c) => firstRun(c)?.text ?? "-")),
    ).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("table import: a merge across another one is cancelled with import/table-degraded", async () => {
    const { elements, codes } = await importTree(
      frame({
        rows: [
          { cells: [tc("a"), tc("tall", "", 'rowSpan="2"'), tc("c")] },
          { cells: [tc("wide", "", 'gridSpan="3"'), tc("", "", 'vMerge="1"'), tc("x")] },
        ],
      }),
    );
    expect(codes).toEqual([`import/table-degraded ${E0}`]);
    const rows = table(elements[0]).rows;
    expect(rows[0]!.cells[1]).toMatchObject({ rowSpan: 2 });
    expect(rows[1]!.cells).toEqual([expect.objectContaining({}), null, {}]);
    expect(rows[1]!.cells[0]?.colSpan).toBeUndefined();
  });

  it("table import: rotation and flips of the frame are ignored with import/table-degraded", async () => {
    const { elements, codes } = await importTree(
      frame({
        rows: [{ cells: plain() }],
        box: { x: 10, y: 20, w: 100, h: 25, rot: 30, flipH: true },
      }),
    );
    expect(codes).toEqual([`import/table-degraded ${E0}`]);
    expect(table(elements[0])).not.toHaveProperty("rotation");
  });

  it("table import: a table larger than 50 columns or 200 rows is dropped with import/element-dropped", async () => {
    const wide = await importTree(frame({ rows: [{ cells: plain(51) }] }));
    expect(wide.elements).toEqual([]);
    expect(wide.diagnostics.map((d) => [d.code, d.data?.["kind"]])).toEqual([
      ["import/element-dropped", "table"],
    ]);
    const tall = await importTree(
      frame({ rows: Array.from({ length: 201 }, () => ({ h: 1, cells: [tc()] })), columns: [50] }),
    );
    expect(tall.elements).toEqual([]);
    expect(tall.codes).toEqual(["import/element-dropped /slides/0"]);
    const largest = await importTree(
      frame({
        rows: Array.from({ length: 200 }, () => ({ h: 1, cells: Array<string>(50).fill(tc()) })),
        columns: Array<number>(50).fill(10),
      }),
    );
    expect(table(largest.elements[0]).rows).toHaveLength(200);
  });

  it("table import: zero widths and heights are clamped to 0.01 with import/value-clamped", async () => {
    const { elements, codes } = await importTree(
      frame({ columns: [0, 50], rows: [{ h: 0, cells: plain() }] }),
    );
    expect(codes).toEqual([`import/value-clamped ${E0}`]);
    expect(table(elements[0])).toMatchObject({ columns: [0.01, 50], w: 50.01, h: 0.01 });
  });

  it("CR3: the cell readers come from import/contract.ts", () => {
    expect(typeof contract.readCellText).toBe("function");
    expect(typeof contract.readLine).toBe("function");
  });
});

describe("table.md import: borders and effects", () => {
  it("table import: neighbours setting a shared border differently take the right or bottom cell's", async () => {
    const { elements, codes } = await importTree(
      frame({
        rows: [
          {
            cells: [
              tc("a", `${line("lnR", "FF0000")}${line("lnB", "FF0000")}`),
              tc("b", line("lnL", "0000FF", 2)),
            ],
          },
          { cells: [tc("c", line("lnT", "00FF00")), tc("d")] },
        ],
      }),
    );
    expect(codes).toEqual([]);
    const rows = table(elements[0]).rows;
    expect(rows[0]!.cells[0]?.border).toEqual({
      r: { color: "#0000FF", width: 2 },
      b: { color: "#00FF00", width: 1 },
    });
    expect(rows[0]!.cells[1]?.border).toEqual({ l: { color: "#0000FF", width: 2 } });
  });

  it("table import: a merged cell disagreeing with two neighbours keeps no border on that side", async () => {
    const { elements } = await importTree(
      frame({
        rows: [
          {
            cells: [
              tc("tall", line("lnR", "FF0000"), 'rowSpan="2"'),
              tc("b", line("lnL", "00FF00")),
            ],
          },
          { cells: [tc("", "", 'vMerge="1"'), tc("d", line("lnL", "0000FF"))] },
        ],
      }),
    );
    const rows = table(elements[0]).rows;
    expect(rows[0]!.cells[0]?.border).toBeUndefined();
    expect(rows[0]!.cells[1]?.border?.l?.color).toBe("#00FF00");
    expect(rows[1]!.cells[1]?.border?.l?.color).toBe("#0000FF");
  });

  it("table import: diagonal borders and cell effects are dropped with import/table-degraded", async () => {
    for (const tcPr of [
      line("lnTlToBr", "FF0000"),
      line("lnBlToTr", "FF0000"),
      '<a:cell3D><a:bevel w="25400" h="25400"/></a:cell3D>',
    ]) {
      const { elements, codes } = await importTree(
        frame({ rows: [{ cells: plain(1).map(() => tc("x", tcPr)) }], columns: [50] }),
      );
      expect(codes).toEqual([`import/table-degraded ${E0}`]);
      expect(table(elements[0]).rows[0]!.cells[0]).not.toHaveProperty("border");
    }
    const none = await importTree(
      frame({ rows: [{ cells: [tc("x", noLine("lnTlToBr"))] }], columns: [50] }),
    );
    expect(none.codes).toEqual([]);
  });
});

describe("table.md import: table styles", () => {
  it("table criterion: the PowerPoint default style gives a header row fill and banded rows", async () => {
    const { elements, diagnostics } = await importTree(
      styled('firstRow="1" bandRow="1"'),
      withStyles(MEDIUM_STYLE_2),
    );
    expect(diagnostics.map((d) => [d.code, d.path, d.data?.["reason"]])).toEqual([
      ["import/table-degraded", E0, "style"],
    ]);
    const rows = table(elements[0]).rows;
    const fills = rows.map((r) => r.cells[0]?.fill?.color);
    // Header: accent1; then band1 (tint 40%), wholeTbl (tint 20%), band1 again.
    expect(fills[0]).toBe("#4472C4");
    expect(fills[1]).toBe(fills[3]);
    expect(new Set(fills).size).toBe(3);
    expect(rows.every((r) => r.cells[0]?.fill?.color === r.cells[1]?.fill?.color)).toBe(true);
    expect(firstRun(rows[0]!.cells[0])).toMatchObject({ color: "#FFFFFF", bold: true });
    expect(firstRun(rows[1]!.cells[0])).toEqual({
      text: "r1a",
      font: "Verdana",
      size: 18,
      color: "#000000",
    });
    // White borders of wholeTbl, a thick bottom border under the header.
    const white = (width: number) => ({ color: "#FFFFFF", width });
    expect(rows[0]!.cells[0]?.border).toEqual({
      l: white(1),
      t: white(1),
      r: white(1),
      b: white(3),
    });
    expect(rows[2]!.cells[1]?.border).toEqual({
      l: white(1),
      t: white(1),
      r: white(1),
      b: white(1),
    });
  });

  it("table import: style parts apply only with their flags", async () => {
    const { elements } = await importTree(styled(""), withStyles(MEDIUM_STYLE_2));
    const rows = table(elements[0]).rows;
    expect(new Set(rows.map((r) => r.cells[0]?.fill?.color)).size).toBe(1);
    expect(firstRun(rows[0]!.cells[0])?.bold).toBeUndefined();
    const banded = table(
      (await importTree(styled('bandRow="1"'), withStyles(MEDIUM_STYLE_2))).elements[0],
    ).rows;
    // Without a header row the bands start at the first row.
    expect(banded[0]!.cells[0]?.fill).toEqual(banded[2]!.cells[0]?.fill);
    expect(banded[0]!.cells[0]?.fill).not.toEqual(banded[1]!.cells[0]?.fill);
  });

  it("table import: first and last columns, last row and the second band are ignored", async () => {
    const { elements } = await importTree(
      styled('firstCol="1" lastCol="1" lastRow="1" bandCol="1"'),
      withStyles(MEDIUM_STYLE_2),
    );
    const rows = table(elements[0]).rows;
    const fills = new Set(rows.flatMap((r) => r.cells.map((c) => c?.fill?.color)));
    expect(fills.size).toBe(1);
    expect(fills.has("#4472C4")).toBe(false);
    expect(rows.flatMap((r) => r.cells.map((c) => firstRun(c)?.bold))).not.toContain(true);
  });

  it("table import: explicit cell properties win over the style", async () => {
    const { elements } = await importTree(
      frame({
        tblPrAttrs: 'firstRow="1"',
        tblPr: `<a:tableStyleId>${DEFAULT_STYLE_ID}</a:tableStyleId>`,
        rows: [
          {
            cells: [
              tc("own", `${noLine("lnL")}${line("lnB", "123456")}${solid("ABCDEF")}`),
              '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" b="0"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>red</a:t></a:r></a:p></a:txBody><a:tcPr><a:noFill/></a:tcPr></a:tc>',
            ],
          },
        ],
      }),
      withStyles(MEDIUM_STYLE_2),
    );
    const [own, red] = table(elements[0]).rows[0]!.cells;
    expect(own?.fill).toEqual({ color: "#ABCDEF" });
    expect(own?.border).toEqual({
      t: { color: "#FFFFFF", width: 1 },
      r: { color: "#FFFFFF", width: 1 },
      b: { color: "#123456", width: 1 },
    });
    expect(red?.fill).toBeUndefined();
    expect(firstRun(red)).toMatchObject({ color: "#FF0000" });
    expect(firstRun(red)?.bold).toBeUndefined();
  });

  it("table import: a style without a definition in the file gives no fill and black 1 pt borders", async () => {
    const black = { color: "#000000", width: 1 };
    for (const extra of [{}, withStyles("")]) {
      const { elements, diagnostics } = await importTree(styled('firstRow="1"', 1), extra);
      expect(diagnostics.map((d) => [d.code, d.path, d.data?.["reason"]])).toEqual([
        ["import/table-degraded", E0, "style"],
      ]);
      for (const cell of table(elements[0]).rows[0]!.cells) {
        expect(cell?.fill).toBeUndefined();
        expect(cell?.border).toEqual({ l: black, t: black, r: black, b: black });
        expect(firstRun(cell)?.bold).toBeUndefined();
      }
    }
  });

  it("table import: a broken table styles relationship gives import/broken-relationship and the built-in defaults", async () => {
    const { elements, codes } = await importOk(
      buildPptx({
        slides: [{ tree: styled('firstRow="1"', 1) }],
        presentationRels: [{ id: "rIdTS", type: TABLE_STYLES_REL, target: "missing.xml" }],
      }),
    ).then((r) => ({ ...r, elements: r.deck.slides[0]!.elements }));
    expect(codes).toEqual(["import/broken-relationship", `import/table-degraded ${E0}`]);
    expect(table(elements[0]).rows[0]!.cells[0]?.border?.l).toEqual({
      color: "#000000",
      width: 1,
    });
  });

  it("table import: one table styles part serves the tables of every slide", async () => {
    const bytes = buildPptx({
      ...withStyles(MEDIUM_STYLE_2),
      slides: [{ tree: styled('firstRow="1"', 1) }, { tree: styled('firstRow="1"', 1) }],
    });
    const { deck, codes } = await importOk(bytes);
    expect(codes).toEqual([
      `import/table-degraded ${E0}`,
      "import/table-degraded /slides/1/elements/0",
    ]);
    for (const slide of deck.slides) {
      expect(table(slide.elements[0]).rows[0]!.cells[0]?.fill?.color).toBe("#4472C4");
    }
  });
});

/** A padded 50 × 200 table with an unknown style: a few kilobytes that become 10 000 cells. */
const hostile = (id: number) =>
  frame({
    columns: Array<number>(50).fill(10),
    rows: Array.from({ length: 200 }, () => ({ h: 1, cells: [] })),
    tblPr: "<a:tableStyleId>{00000000-0000-0000-0000-000000000000}</a:tableStyleId>",
  }).replace('id="4"', `id="${id}"`);

describe("table.md import: limits and package rules (decisions.md I120–I122)", () => {
  it("08 limits: table cells are charged to maxGridCells; past it the import fails with limit/grid-cells", async () => {
    // Ten padded 50 × 200 tables fit the default; the eleventh fails before it is built.
    expect(DEFAULT_IMPORT_LIMITS.maxGridCells).toBe(100_000);
    const tree = Array.from({ length: 3 }, (_, i) => hostile(10 + i)).join("");
    expect(tree.length).toBeLessThan(25_000);
    const bytes = buildPptx({ slides: [{ tree }] });
    expect(await importError(bytes, { limits: { maxGridCells: 29_999 } })).toEqual([
      "limit/grid-cells",
    ]);
    expect(
      (await importOk(bytes, { limits: { maxGridCells: 30_000 } })).deck.slides[0]!.elements,
    ).toHaveLength(3);
  });

  it("table import: a table styles part with another content type is a broken relationship", async () => {
    const spec = withStyles(MEDIUM_STYLE_2);
    const { codes, elements } = await importTree(styled('firstRow="1"', 1), {
      ...spec,
      parts: spec.parts!.map((part) => ({
        ...part,
        contentType: "application/vnd.openxmlformats-officedocument.oleObject",
      })),
    });
    expect(codes).toEqual(["import/broken-relationship", `import/table-degraded ${E0}`]);
    expect(table(elements[0]).rows[0]!.cells[0]?.fill).toBeUndefined();
  });

  it("chart import: a chart relationship to a part of another content type is dropped, not parsed", async () => {
    const { codes, elements } = await importTree(
      graphicFrame(
        "http://schemas.openxmlformats.org/drawingml/2006/chart",
        '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdC"/>',
      ),
      {
        slide: { rels: [{ id: "rIdC", type: "chart", target: "../embeddings/oleObject1.bin" }] },
        parts: [
          {
            name: "ppt/embeddings/oleObject1.bin",
            data: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x3c, 0x00, 0xff]),
            contentType: "application/vnd.openxmlformats-officedocument.oleObject",
          },
        ],
      },
    );
    expect(elements).toEqual([]);
    expect(codes).toContain("import/broken-relationship /slides/0");
  });
});

describe("table.md import: review cases", () => {
  it("table import: effects of the whole table are dropped with import/table-degraded", async () => {
    for (const effects of [
      '<a:effectLst><a:outerShdw blurRad="10"><a:srgbClr val="000000"/></a:outerShdw></a:effectLst>',
      '<a:effectDag><a:blur rad="10"/></a:effectDag>',
    ]) {
      const { diagnostics } = await importTree(
        frame({ tblPr: effects, rows: [{ cells: plain() }] }),
      );
      expect(diagnostics.map((d) => [d.code, d.data?.["reason"]])).toEqual([
        ["import/table-degraded", "effects"],
      ]);
    }
    expect(
      (await importTree(frame({ tblPr: "<a:effectLst/>", rows: [{ cells: plain() }] }))).codes,
    ).toEqual([]);
  });

  it("table import: a merge marker outside a merge is read as a cell with import/table-degraded", async () => {
    const { elements, diagnostics } = await importTree(
      frame({ rows: [{ cells: [tc("a", "", 'hMerge="1"'), tc("b", "", 'vMerge="1"')] }] }),
    );
    expect(diagnostics.map((d) => [d.code, d.data?.["reason"], d.data?.["count"]])).toEqual([
      ["import/table-degraded", "merge", 2],
    ]);
    expect(table(elements[0]).rows[0]!.cells.map((c) => firstRun(c)?.text)).toEqual(["a", "b"]);
  });

  it("table import: a table without columns or rows is dropped with import/element-dropped", async () => {
    for (const tree of [
      frame({ columns: [], rows: [{ cells: [] }] }),
      frame({ columns: [50], rows: [] }),
      graphicFrame(URI, ""),
    ]) {
      const { elements, diagnostics } = await importTree(tree);
      expect(elements).toEqual([]);
      expect(diagnostics.map((d) => [d.code, d.data?.["kind"], d.data?.["reason"]])).toEqual([
        ["import/element-dropped", "table", "empty"],
      ]);
    }
  });

  it("table import: a merge that would hide text of a cell without a merge marker is cancelled", async () => {
    const { elements, diagnostics } = await importTree(
      frame({
        rows: [
          { cells: [tc("anchor", "", 'gridSpan="2"'), tc("LOST TEXT")] },
          { cells: [tc("tall", "", 'rowSpan="2"'), tc("x")] },
          { cells: [tc("below"), tc("y")] },
        ],
      }),
    );
    expect(diagnostics.map((d) => [d.code, d.data?.["reason"], d.data?.["count"]])).toEqual([
      ["import/table-degraded", "merge", 2],
    ]);
    expect(table(elements[0]).rows.map((r) => r.cells.map((c) => firstRun(c)?.text))).toEqual([
      ["anchor", "LOST TEXT"],
      ["tall", "x"],
      ["below", "y"],
    ]);
    // An empty covered cell without a marker is still covered.
    const empty = await importTree(
      frame({ rows: [{ cells: [tc("a", "", 'gridSpan="2"'), tc()] }] }),
    );
    expect(empty.codes).toEqual([]);
    expect(table(empty.elements[0]).rows[0]!.cells[1]).toBeNull();
  });

  it("table import: padded positions and cells of a cancelled merge take the table style", async () => {
    const { elements } = await importTree(
      frame({
        tblPrAttrs: 'firstRow="1"',
        tblPr: `<a:tableStyleId>${DEFAULT_STYLE_ID}</a:tableStyleId>`,
        rows: [{ cells: [tc("a")] }, { cells: [tc("b", "", 'gridSpan="5"'), tc("c")] }],
        columns: [50, 50],
      }),
      withStyles(MEDIUM_STYLE_2),
    );
    const rows = table(elements[0]).rows;
    expect(rows[0]!.cells[1]?.fill).toEqual(rows[0]!.cells[0]?.fill);
    expect(rows[0]!.cells[1]?.border?.b).toEqual({ color: "#FFFFFF", width: 3 });
    expect(rows[1]!.cells[1]?.fill).toEqual(rows[1]!.cells[0]?.fill);
    expect(rows[1]!.cells[1]?.fill).toBeDefined();
  });

  it("table import: a table in a scaled group has its columns and rows scaled with the frame", async () => {
    const { elements } = await importTree(
      grpSp(
        { box: { x: 0, y: 0, w: 200, h: 100 }, child: { x: 0, y: 0, w: 100, h: 200 } },
        frame({
          columns: [30, 70.01],
          rows: [
            { h: 25, cells: plain() },
            { h: 15, cells: plain() },
          ],
        }),
      ),
    );
    const result = table(elements[0]);
    expect(result.columns).toEqual([60, 140.02]);
    expect(result.rows.map((r) => r.height)).toEqual([12.5, 7.5]);
    expect(result).toMatchObject({ x: 20, y: 10, w: 200.02, h: 20 });
  });
});
