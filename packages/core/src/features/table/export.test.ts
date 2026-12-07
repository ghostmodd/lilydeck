import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbColor, arbDecimal, arbTextBody } from "../../../test/support/arbitraries.ts";
import { partText, partXml, readPackage } from "../../../test/support/pptx.ts";
import { createMemoryAssetStore } from "../../assets/memory_store.ts";
import { exportPptx } from "../../export/index.ts";
import { importPptx } from "../../import/index.ts";
import { attr, child, children, type XmlNode } from "../../internal/xml/index.ts";
import { NS } from "../../internal/ooxml/vocabulary.ts";
import { normalize } from "../../normalize.ts";
import type { Deck } from "../../schema/deck.ts";
import reference from "./fixtures/table.deck.json" with { type: "json" };
import type { TableCell, TableElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;

async function exported(d: Deck): Promise<ReadonlyMap<string, Uint8Array>> {
  const result = await exportPptx(d, createMemoryAssetStore());
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return readPackage(result.value);
}

/** The shape tree children of slide `n` as text. */
async function shapeTree(d: Deck, n = 1): Promise<string> {
  const xml = partText(await exported(d), `ppt/slides/slide${n}.xml`);
  return xml.slice(xml.indexOf("</p:grpSpPr>") + "</p:grpSpPr>".length, xml.indexOf("</p:spTree>"));
}

/** `a:tc` elements of slide `n`, row by row. */
async function cellGrid(d: Deck, n = 1): Promise<XmlNode[][]> {
  const root = partXml(await exported(d), `ppt/slides/slide${n}.xml`);
  const find = (node: XmlNode, local: string): XmlNode | undefined => {
    for (const item of node.children) {
      if (!("name" in item)) continue;
      if (item.name === `a:${local}`) return item;
      const found = find(item, local);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const tbl = find(root, "tbl") as XmlNode;
  return children(tbl, NS.a, "tr").map((tr) => children(tr, NS.a, "tc"));
}

const NO_BORDERS =
  "<a:lnL><a:noFill/></a:lnL><a:lnR><a:noFill/></a:lnR><a:lnT><a:noFill/></a:lnT><a:lnB><a:noFill/></a:lnB>";

describe("table: export (features/table.md, Экспорт)", () => {
  it("table: a cell without text is one empty paragraph; every property is explicit", async () => {
    expect(await shapeTree(deck(), 2)).toBe(
      [
        "<p:graphicFrame>",
        '<p:nvGraphicFramePr><p:cNvPr id="2" name="lilideck:e2"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>',
        '<p:xfrm><a:off x="4826000" y="2794000"/><a:ext cx="2540000" cy="1270000"/></p:xfrm>',
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>',
        '<a:tblPr/><a:tblGrid><a:gridCol w="2540000"/></a:tblGrid>',
        '<a:tr h="1270000"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody>',
        `<a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="t">${NO_BORDERS}<a:noFill/></a:tcPr>`,
        "</a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>",
      ].join(""),
    );
  });

  it("table: no table style: a:tblPr without style id and banding flags", async () => {
    const xml = await shapeTree(deck());
    expect(xml).toContain("<a:tblPr/>");
    expect(xml).not.toContain("tableStyleId");
  });

  it("table: columns, row heights and the frame in EMU", async () => {
    const xml = await shapeTree(deck());
    expect(xml).toContain(
      '<p:xfrm><a:off x="1651000" y="1219200"/><a:ext cx="8890000" cy="1879600"/></p:xfrm>',
    );
    expect(xml).toContain(
      '<a:tblGrid><a:gridCol w="2540000"/><a:gridCol w="1905000"/><a:gridCol w="1905000"/><a:gridCol w="2540000"/></a:tblGrid>',
    );
    expect([...xml.matchAll(/<a:tr h="(\d+)">/g)].map((m) => m[1])).toEqual([
      "508000",
      "457200",
      "457200",
      "457200",
    ]);
  });

  it("table: spans on the origin, hMerge within the row, vMerge otherwise", async () => {
    const grid = await cellGrid(deck());
    const merge = (tc: XmlNode) =>
      [attr(tc, "gridSpan"), attr(tc, "rowSpan"), attr(tc, "hMerge"), attr(tc, "vMerge")]
        .map((v) => v ?? "-")
        .join(" ");
    expect(grid.map((row) => row.map(merge))).toEqual([
      ["2 - - -", "- - 1 -", "- - - -", "- - - -"],
      ["- 2 - -", "- - - -", "- - - -", "- - - -"],
      ["- - - 1", "- - - -", "- - - -", "- - - -"],
      ["- - - -", "3 - - -", "- - 1 -", "- - 1 -"],
    ]);
    // A covered position holds an empty paragraph and no properties.
    const covered = grid[0]![1]!;
    expect(child(covered, NS.a, "tcPr")).toBeUndefined();
    expect(children(child(covered, NS.a, "txBody")!, NS.a, "p")).toHaveLength(1);
  });

  it("table: a position covered by a two-dimensional merge outside its first row is vMerge", async () => {
    const d = deck();
    Object.assign(d.slides[1]!.elements[0]!, {
      columns: [100, 100],
      rows: [
        { height: 50, cells: [{ colSpan: 2, rowSpan: 2 }, null] },
        { height: 50, cells: [null, null] },
      ],
    });
    const grid = await cellGrid(d, 2);
    expect(grid.map((row) => row.map((tc) => Object.keys(tc.attrs).join(",")))).toEqual([
      ["gridSpan,rowSpan", "hMerge"],
      ["vMerge", "vMerge"],
    ]);
  });

  it("table: valign is a:tcPr/@anchor, inset the margins, fill and borders explicit", async () => {
    const xml = await shapeTree(deck());
    // Row 2, column 4: custom inset; row 3, column 4: a translucent fill.
    expect(xml).toContain(
      '<a:tcPr marL="152400" marR="152400" marT="25400" marB="25400" anchor="t">',
    );
    expect(xml).toContain('anchor="ctr">');
    expect(xml).toContain('anchor="b">');
    expect(xml).toContain(
      `${NO_BORDERS}<a:solidFill><a:srgbClr val="3E7CB1"><a:alpha val="25000"/></a:srgbClr></a:solidFill></a:tcPr>`,
    );
    // The total row: top and bottom borders, the bottom one translucent.
    expect(xml).toContain(
      '<a:lnL><a:noFill/></a:lnL><a:lnR><a:noFill/></a:lnR><a:lnT w="19050"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:prstDash val="solid"/></a:lnT>' +
        '<a:lnB w="19050"><a:solidFill><a:srgbClr val="1F2933"><a:alpha val="50000"/></a:srgbClr></a:solidFill><a:prstDash val="solid"/></a:lnB><a:noFill/></a:tcPr>',
    );
  });

  it("table: cell text follows the text rules of a shape", async () => {
    const xml = await shapeTree(deck());
    expect(xml).toContain(
      '<a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr marL="0" indent="0" algn="ctr"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>' +
        '<a:r><a:rPr sz="1600" b="1" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>Region</a:t></a:r>',
    );
  });

  it("table criterion: the reference deck with merges, fills, borders and alignment passes round-trip (G2)", async () => {
    const result = await exportPptx(deck(), createMemoryAssetStore());
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const imported = await importPptx(result.value);
    if (!imported.ok) throw new Error(JSON.stringify(imported.diagnostics));
    expect(imported.diagnostics).toEqual([]);
    expect(normalize(imported.value.deck)).toEqual(deck());
  });
});

/**
 * A random valid table: up to 4 × 4, an optional merge at the top left, every cell with
 * optional text, fill and borders. Only `r` and `b` (and `l`, `t` on the outer edges) are
 * set, so no shared border is set twice.
 */
const arbTable: fc.Arbitrary<TableElement> = fc
  .record({
    columns: fc.array(arbDecimal(1, 200), { minLength: 1, maxLength: 4 }),
    heights: fc.array(arbDecimal(1, 100), { minLength: 1, maxLength: 4 }),
    span: fc.record({ c: fc.integer({ min: 1, max: 4 }), r: fc.integer({ min: 1, max: 4 }) }),
    cells: fc.array(
      fc.record(
        {
          text: arbTextBody(["s1"]).map(({ wrap: _wrap, ...body }) => body),
          fill: fc.record({ color: arbColor }),
          l: fc.record({ color: arbColor, width: arbDecimal(0.01, 10) }),
          t: fc.record({ color: arbColor, width: arbDecimal(0.01, 10) }),
          r: fc.record({ color: arbColor, width: arbDecimal(0.01, 10) }),
          b: fc.record({
            color: arbColor,
            width: arbDecimal(0.01, 10),
            opacity: arbDecimal(0.01, 1),
          }),
        },
        { requiredKeys: [] },
      ),
      { minLength: 16, maxLength: 16 },
    ),
  })
  .map(({ columns, heights, span, cells }) => {
    const colSpan = Math.min(span.c, columns.length);
    const rowSpan = Math.min(span.r, heights.length);
    const sum = (values: number[]) => values.reduce((s, v) => s + Math.round(v * 100), 0) / 100;
    return {
      id: "e1",
      type: "table",
      x: 10,
      y: 10,
      w: sum(columns),
      h: sum(heights),
      columns,
      rows: heights.map((height, r) => ({
        height,
        cells: columns.map((_, c): TableCell | null => {
          if (r < rowSpan && c < colSpan && (r > 0 || c > 0)) return null;
          const source = cells[r * 4 + c]!;
          const border = Object.fromEntries(
            (["l", "t", "r", "b"] as const).flatMap((side) =>
              source[side] === undefined || (side === "l" && c > 0) || (side === "t" && r > 0)
                ? []
                : [[side, source[side]]],
            ),
          );
          const cell: TableCell = {};
          if (source.text !== undefined) cell.text = source.text;
          if (source.fill !== undefined) cell.fill = source.fill;
          if (Object.keys(border).length > 0) cell.border = border;
          if (r === 0 && c === 0 && colSpan > 1) cell.colSpan = colSpan;
          if (r === 0 && c === 0 && rowSpan > 1) cell.rowSpan = rowSpan;
          return cell;
        }),
      })),
    };
  });

describe("table: round-trip of random tables (G2)", () => {
  it("05 G2: random tables come back equal", { timeout: 120_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(arbTable, async (element) => {
        const d = normalize({
          ...deck(),
          slides: [{ id: "s1", background: { color: "#FFFFFF" }, elements: [element] }],
        });
        const result = await exportPptx(d, createMemoryAssetStore());
        if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
        const imported = await importPptx(result.value);
        if (!imported.ok) throw new Error(JSON.stringify(imported.diagnostics));
        expect(normalize(imported.value.deck)).toEqual(d);
      }),
      { numRuns: 60 },
    );
  });
});
