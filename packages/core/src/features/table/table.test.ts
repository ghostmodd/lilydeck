import { describe, expect, it } from "vitest";
import { normalize } from "../../normalize.ts";
import { apply } from "../../semantic/apply.ts";
import type { Op } from "../../semantic/ops/schema.ts";
import { outline, type OutlineSlotValue } from "../../outline.ts";
import type { Deck } from "../../schema/deck.ts";
import { validate } from "../../validate.ts";
import reference from "./fixtures/table.deck.json" with { type: "json" };
import { tableOutliner } from "./outline.ts";
import { TABLE_LIMITS, type TableCell, type TableElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;
const table = (d: Deck, slide = 0) => d.slides[slide]!.elements[0] as TableElement;
const codes = (d: Deck) => validate(d).diagnostics.map((x) => `${x.code} ${x.path ?? ""}`);
const E = "/slides/1/elements/0";
const stroke = (color: string, width = 1) => ({ color, width });

/** Slide 2 of the reference deck replaced by a grid of `columns` × `rows` empty cells of 10 pt. */
function grid(columns: number, rows: number): Deck {
  const d = deck();
  Object.assign(table(d, 1), {
    w: columns * 10,
    h: rows * 10,
    columns: Array<number>(columns).fill(10),
    rows: Array.from({ length: rows }, () => ({
      height: 10,
      cells: Array.from({ length: columns }, (): TableCell => ({})),
    })),
  });
  return d;
}
const cells = (d: Deck, r: number) => table(d, 1).rows[r]!.cells;

describe("table: schema (features/table.md, Правила валидации)", () => {
  it("table: reference deck is valid and in normal form", () => {
    expect(validate(deck()).diagnostics).toEqual([]);
    expect(normalize(deck())).toEqual(deck());
  });

  it("table rule: 1 to 50 columns", () => {
    expect(codes(grid(TABLE_LIMITS.columns, 1))).toEqual([]);
    expect(codes(grid(TABLE_LIMITS.columns + 1, 1))).toEqual([`schema/table-grid ${E}/columns`]);
    const empty = grid(1, 1);
    Object.assign(table(empty, 1), { columns: [], w: 0, rows: [{ height: 10, cells: [] }] });
    expect(codes(empty)).toEqual([`schema/table-grid ${E}/columns`]);
  });

  it("table rule: 1 to 200 rows", () => {
    expect(codes(grid(1, TABLE_LIMITS.rows))).toEqual([]);
    expect(codes(grid(1, TABLE_LIMITS.rows + 1))).toEqual([`schema/table-grid ${E}/rows`]);
    const empty = grid(1, 1);
    Object.assign(table(empty, 1), { rows: [], h: 0 });
    expect(codes(empty)).toEqual([`schema/table-grid ${E}/rows`]);
  });

  it("table rule: every row has cells.length equal to columns.length", () => {
    const d = grid(2, 2);
    cells(d, 1).pop();
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/1/cells`]);
  });

  it("table rule: column widths and row heights are greater than 0", () => {
    const d = grid(2, 2);
    Object.assign(table(d, 1), {
      columns: [20, 0],
      rows: [table(d, 1).rows[0], { ...table(d, 1).rows[1], height: -10 }],
    });
    expect(codes(d)).toEqual([
      `schema/table-grid ${E}/columns/1`,
      `schema/table-grid ${E}/rows/1/height`,
      `schema/table-grid ${E}/h`,
    ]);
  });

  it("table rule: widths add up to w and heights to h exactly, in hundredths", () => {
    const d = grid(3, 1);
    Object.assign(table(d, 1), { columns: [10.01, 10.01, 10.01], w: 30.03 });
    expect(codes(d)).toEqual([]);
    table(d, 1).w = 30.02;
    table(d, 1).h = 10.01;
    expect(codes(d)).toEqual([`schema/table-grid ${E}/w`, `schema/table-grid ${E}/h`]);
  });

  it("table rule: colSpan and rowSpan are integers of at least 1", () => {
    for (const [field, value] of [
      ["colSpan", 0],
      ["rowSpan", 1.5],
      ["colSpan", -1],
    ] as const) {
      const d = grid(2, 2);
      cells(d, 0)[0] = { [field]: value };
      expect(codes(d)).toContain(`schema/table-grid ${E}/rows/0/cells/0/${field}`);
    }
  });

  it("table rule: a merged rectangle stays inside the grid", () => {
    const d = grid(2, 2);
    cells(d, 1)[1] = { colSpan: 2 };
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/1/cells/1`]);
    const down = grid(2, 2);
    cells(down, 1)[0] = { rowSpan: 2 };
    expect(codes(down)).toEqual([`schema/table-grid ${E}/rows/1/cells/0`]);
  });

  it("table rule: a position covered by a merge, other than its origin, is null", () => {
    const d = grid(2, 2);
    cells(d, 0)[0] = { colSpan: 2, rowSpan: 2 };
    cells(d, 0)[1] = null;
    cells(d, 1)[0] = null;
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/1/cells/1`]);
    cells(d, 1)[1] = null;
    expect(codes(d)).toEqual([]);
  });

  it("table rule: every null is covered by exactly one merge", () => {
    const d = grid(2, 2);
    cells(d, 1)[1] = null;
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/1/cells/1`]);
    const twice = grid(3, 2);
    cells(twice, 0)[0] = { colSpan: 2 };
    cells(twice, 0)[1] = null;
    cells(twice, 1)[0] = null;
    expect(codes(twice)).toContain(`schema/table-grid ${E}/rows/1/cells/0`);
  });

  it("table rule: two merges do not overlap", () => {
    const d = grid(3, 2);
    cells(d, 0)[1] = { rowSpan: 2 };
    cells(d, 1)[0] = { colSpan: 2 };
    cells(d, 1)[1] = null;
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/1/cells/1`]);
  });

  it("table rule: a border set by both neighbours has one value", () => {
    const d = grid(2, 2);
    cells(d, 0)[0] = { border: { r: stroke("#FF0000"), b: stroke("#00FF00") } };
    cells(d, 0)[1] = { border: { l: stroke("#FF0000") } };
    cells(d, 1)[0] = { border: { t: stroke("#00FF00", 2) } };
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/1/cells/0/border/t`]);
    cells(d, 1)[0] = { border: { t: { ...stroke("#00FF00"), opacity: 1 } } };
    expect(codes(d)).toEqual([]);
  });

  it("table rule: shared borders of a merged cell are checked against each neighbour", () => {
    const d = grid(2, 2);
    cells(d, 0)[0] = { rowSpan: 2, border: { r: stroke("#FF0000") } };
    cells(d, 1)[0] = null;
    cells(d, 1)[1] = { border: { l: stroke("#0000FF") } };
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/1/cells/1/border/l`]);
  });

  it("table rule: the text of a cell has no wrap", () => {
    const d = grid(1, 1);
    cells(d, 0)[0] = {
      text: {
        wrap: true,
        paragraphs: [{ runs: [{ text: "a", font: "Arial", size: 12, color: "#000000" }] }],
      },
    };
    expect(codes(d)).toEqual([`schema/table-grid ${E}/rows/0/cells/0/text/wrap`]);
  });

  it("table: unknown fields of a cell and a table are errors", () => {
    const d = grid(1, 1);
    (cells(d, 0)[0] as Record<string, unknown>).merge = true;
    (table(d, 1) as unknown as Record<string, unknown>).rotation = 90;
    expect(codes(d).sort()).toEqual([
      `schema/unknown-field ${E}/rotation`,
      `schema/unknown-field ${E}/rows/0/cells/0/merge`,
    ]);
  });
});

describe("table: normal form and references inside cells", () => {
  it("table: normalize reaches the cells: defaults dropped, colors upper-cased, numbers rounded", () => {
    const d = grid(1, 1);
    cells(d, 0)[0] = {
      colSpan: 1,
      rowSpan: 1,
      fill: { color: "#abcdef", opacity: 1 },
      border: { b: { color: "#000000", width: 1.004 } },
    };
    expect(cells(normalize(d), 0)[0]).toEqual({
      fill: { color: "#ABCDEF" },
      border: { b: { color: "#000000", width: 1 } },
    });
  });

  it("table: a slide link in a cell must resolve (schema/dangling-link)", () => {
    const d = grid(1, 1);
    const run = { text: "go", font: "Arial", size: 12, color: "#000000", link: { slide: "s9" } };
    cells(d, 0)[0] = { text: { paragraphs: [{ runs: [run] }] } };
    expect(codes(d)).toEqual([
      `schema/dangling-link ${E}/rows/0/cells/0/text/paragraphs/0/runs/0/link/slide`,
    ]);
  });
});

describe("table: outline (04-semantic.md)", () => {
  it("table outline: every row, cells as inline Markdown, covered positions empty, no headerRow", () => {
    expect(tableOutliner.outline(table(deck()))).toEqual({
      id: "e1",
      type: "table",
      table: {
        rows: [
          ["**Region**", "", "**Q1**", "**Q2**"],
          ["*North*", "East", "10", "12"],
          ["", "", "8", "9"],
          ["**Total**", "**39 **units", "", ""],
        ],
      },
    });
  });

  it("table outline: paragraphs of a cell are joined by a line break", () => {
    const d = grid(1, 1);
    const run = (text: string) => ({ text, font: "Arial", size: 12, color: "#000000" });
    cells(d, 0)[0] = { text: { paragraphs: [{ runs: [run("a")] }, { runs: [run("b")] }] } };
    expect(outline(d).slides[1]!.elements).toEqual([
      { id: "e2", type: "table", table: { rows: [["a\nb"]] } },
    ]);
  });
});

describe("table: canonical operations (features/table.md, text/overflow)", () => {
  it("table: a cell text that does not fit its merged rectangle gives text/overflow", () => {
    const d = deck();
    const long = { text: "x ".repeat(80), font: "Arial", size: 14, color: "#1F2933" };
    const rows = structuredClone(table(d).rows);
    rows[1]!.cells[0]!.text = { paragraphs: [{ runs: [long] }] };
    const result = apply(d, [{ op: "updateElement", element: "e1", set: { rows } }] as Op[]);
    expect(result.diagnostics.map((x) => `${x.code} ${x.path ?? ""}`)).toEqual([
      "text/overflow /0/set/rows/1/cells/0/text",
    ]);
    const fits = apply(deck(), [
      { op: "addElement", slide: "s2", element: (({ id: _id, ...rest }) => rest)(table(deck())) },
    ] as unknown as Op[]);
    expect(fits.diagnostics).toEqual([]);
  });
});

describe("table: updateElement with a pointer (04-semantic.md, ElementPatch)", () => {
  it("table: a pointer changes one cell run and keeps fonts, fills and borders", () => {
    const d = deck();
    const key = "/rows/1/cells/0/text/paragraphs/0/runs/0";
    const result = apply(d, [
      {
        op: "updateElement",
        element: "e1",
        set: { [`${key}/text`]: "Translated", [`${key}/color`]: "#2563EB" },
      },
    ] as Op[]);
    expect(result.diagnostics).toEqual([]);
    const expected = structuredClone(table(d));
    Object.assign(expected.rows[1]!.cells[0]!.text!.paragraphs[0]!.runs[0]!, {
      text: "Translated",
      color: "#2563EB",
    });
    expect(result.ok && table(result.value.deck)).toEqual(expected);
  });

  it("table: a cell text set by a pointer is estimated, and a broken grid is reported", () => {
    const long = { text: "x ".repeat(80), font: "Arial", size: 14, color: "#1F2933" };
    const overflow = apply(deck(), [
      {
        op: "updateElement",
        element: "e1",
        set: { "/rows/1/cells/0/text/paragraphs/0/runs/0": long },
      },
    ] as Op[]);
    expect(overflow.diagnostics.map((x) => `${x.code} ${x.path ?? ""}`)).toEqual([
      "text/overflow /0/set/rows/1/cells/0/text",
    ]);
    const shorter = { ...long, text: "x ".repeat(60) };
    const overflowing = (overflow as { value: { deck: Deck } }).value.deck;
    const second = apply(overflowing, [
      {
        op: "updateElement",
        element: "e1",
        set: {
          "/rows/1/cells/0/text/paragraphs/0/runs/0": shorter,
          "/rows/1/cells/1/text/paragraphs/0/runs/0": long,
        },
      },
    ] as Op[]);
    expect(second.diagnostics.map((x) => `${x.code} ${x.path ?? ""}`)).toEqual([
      "text/overflow /0/set/rows/1/cells/1/text",
    ]);
    const covered = apply(deck(), [
      { op: "updateElement", element: "e1", set: { "/rows/1/cells/0": null } },
    ] as Op[]);
    expect(covered.ok).toBe(false);
    expect(covered.diagnostics.map((x) => x.code)).toContain("schema/table-grid");
  });
});

describe("table: outline of a slot-labelled table (04-semantic.md, SlotValue)", () => {
  it("table outline: a table with a slot label is a TableValue in slots", () => {
    const d = grid(2, 1);
    const run = (text: string) => ({ text, font: "Arial", size: 12, color: "#000000" });
    cells(d, 0)[0] = { text: { paragraphs: [{ runs: [run("a")] }] } };
    table(d, 1).slot = "data";
    const slots: Record<string, OutlineSlotValue> | undefined = outline(d).slides[1]!.slots;
    expect(slots).toEqual({ data: { rows: [["a", ""]] } });
  });
});

describe("table: updateElement with new columns re-estimates the cell text", () => {
  it("table: narrower columns that make a cell overflow give text/overflow", () => {
    const d = deck();
    const columns = [20, 330, 150, 200];
    const result = apply(d, [{ op: "updateElement", element: "e1", set: { columns } }] as Op[]);
    expect(result.diagnostics.map((x) => `${x.code} ${x.path ?? ""}`)).toContain(
      "text/overflow /0/set/rows/1/cells/0/text",
    );
  });
});
