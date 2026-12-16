import { describe, expect, it } from "vitest";
import { partText, readPackage } from "../../../test/support/pptx.ts";
import { createMemoryAssetStore } from "../../assets/memory_store.ts";
import { createDeck } from "../../create_deck.ts";
import { DASH_PRESETS } from "../../export/drawingml.ts";
import { exportPptx } from "../../export/index.ts";
import type { Deck } from "../../schema/deck.ts";
import { GEOMETRY_PRESETS } from "./export.ts";
import reference from "./fixtures/shape.deck.json" with { type: "json" };
import type { ShapeElement } from "./schema.ts";

/** The shape tree children of slide `n` (everything after the root group properties). */
async function shapeTree(deck: Deck, n = 1): Promise<string> {
  const result = await exportPptx(deck, createMemoryAssetStore());
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const xml = partText(await readPackage(result.value), `ppt/slides/slide${n}.xml`);
  return xml.slice(xml.indexOf("</p:grpSpPr>") + "</p:grpSpPr>".length, xml.indexOf("</p:spTree>"));
}

function oneShape(shape: Partial<ShapeElement>): Deck {
  const deck = createDeck();
  deck.slides.push(
    {
      id: "s1",
      background: { color: "#FFFFFF" },
      elements: [
        { id: "e1", type: "shape", geometry: "rect", x: 10, y: 20, w: 100, h: 50, ...shape },
      ],
    },
    { id: "s2", background: { color: "#FFFFFF" }, elements: [] },
  );
  return deck;
}

const RUN = { font: "Arial", size: 12, color: "#112233" } as const;

describe("shape: export (features/shape.md, Экспорт)", () => {
  it("shape: the shape tree of the reference deck is the expected XML", async () => {
    expect(await shapeTree(structuredClone(reference) as Deck)).toBe(
      [
        "<p:sp>",
        '<p:nvSpPr><p:cNvPr id="2" name="lilydeck:e1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>',
        '<p:spPr><a:xfrm><a:off x="609600" y="508000"/><a:ext cx="10972800" cy="812800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>',
        '<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>',
        '<a:p><a:pPr marL="0" indent="0" algn="ctr"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>',
        '<a:r><a:rPr sz="3200" b="1" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>Shapes and text</a:t></a:r>',
        '<a:endParaRPr sz="3200" b="1" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:endParaRPr></a:p></p:txBody></p:sp>',
        "<p:sp>",
        '<p:nvSpPr><p:cNvPr id="3" name="lilydeck:e2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>',
        '<p:spPr><a:xfrm><a:off x="609600" y="1574800"/><a:ext cx="5334000" cy="4673600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="F5F7FA"><a:alpha val="50000"/></a:srgbClr></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="9AA5B1"><a:alpha val="80000"/></a:srgbClr></a:solidFill><a:prstDash val="solid"/></a:ln></p:spPr>',
        '<p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="b"><a:noAutofit/></a:bodyPr><a:lstStyle/>',
        '<a:p><a:pPr marL="304800" lvl="0" indent="-304800" algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>',
        '<a:r><a:rPr sz="2000" b="0" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>Level 0</a:t></a:r>',
        '<a:endParaRPr sz="2000" b="0" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:endParaRPr></a:p>',
        '<a:p><a:pPr marL="609600" lvl="1" indent="-304800" algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>',
        '<a:r><a:rPr sz="1800" b="0" i="1" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>Level 1</a:t></a:r>',
        '<a:endParaRPr sz="1800" b="0" i="1" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:endParaRPr></a:p>',
        '<a:p><a:pPr marL="914400" lvl="2" indent="-304800" algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buFont typeface="Arial"/><a:buAutoNum type="arabicPeriod"/></a:pPr>',
        '<a:r><a:rPr sz="1600" b="0" i="0" u="sng" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>Level 2</a:t></a:r>',
        '<a:endParaRPr sz="1600" b="0" i="0" u="sng" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:endParaRPr></a:p>',
        '<a:p><a:pPr marL="0" indent="0" algn="just"><a:lnSpc><a:spcPct val="150000"/></a:lnSpc><a:spcBef><a:spcPts val="600"/></a:spcBef><a:spcAft><a:spcPts val="1200"/></a:spcAft><a:buNone/></a:pPr>',
        '<a:r><a:rPr sz="1400" b="0" i="0" u="none" strike="sngStrike"><a:solidFill><a:srgbClr val="52606D"/></a:solidFill><a:latin typeface="Times New Roman"/><a:ea typeface="Times New Roman"/><a:cs typeface="Times New Roman"/></a:rPr><a:t>Line one</a:t></a:r>',
        '<a:br><a:rPr sz="1400" b="0" i="0" u="none" strike="sngStrike"><a:solidFill><a:srgbClr val="52606D"/></a:solidFill><a:latin typeface="Times New Roman"/><a:ea typeface="Times New Roman"/><a:cs typeface="Times New Roman"/></a:rPr></a:br>',
        '<a:r><a:rPr sz="1400" b="0" i="0" u="none" strike="sngStrike"><a:solidFill><a:srgbClr val="52606D"/></a:solidFill><a:latin typeface="Times New Roman"/><a:ea typeface="Times New Roman"/><a:cs typeface="Times New Roman"/></a:rPr><a:t>line two\twith a tab </a:t></a:r>',
        '<a:r><a:rPr sz="1400" b="0" i="0" u="sng" strike="noStrike"><a:solidFill><a:srgbClr val="0B69A3"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/><a:hlinkClick r:id="rId3"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick></a:rPr><a:t>a web link</a:t></a:r>',
        '<a:r><a:rPr sz="1400" b="0" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="52606D"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t> and </a:t></a:r>',
        '<a:r><a:rPr sz="1400" b="0" i="0" u="sng" strike="noStrike"><a:solidFill><a:srgbClr val="0B69A3"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/><a:hlinkClick r:id="rId4" action="ppaction://hlinksldjump"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick></a:rPr><a:t>a slide link</a:t></a:r>',
        '<a:endParaRPr sz="1400" b="0" i="0" u="sng" strike="noStrike"><a:solidFill><a:srgbClr val="0B69A3"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/><a:hlinkClick r:id="rId4" action="ppaction://hlinksldjump"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick></a:endParaRPr></a:p></p:txBody></p:sp>',
        "<p:sp>",
        '<p:nvSpPr><p:cNvPr id="4" name="lilydeck:e3"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>',
        '<p:spPr><a:xfrm rot="1800000" flipH="1"><a:off x="6248400" y="1574800"/><a:ext cx="2540000" cy="1524000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="3E7CB1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>',
        "<p:sp>",
        '<p:nvSpPr><p:cNvPr id="5" name="lilydeck:e4"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>',
        '<p:spPr><a:xfrm rot="18930000" flipV="1"><a:off x="9042400" y="1574800"/><a:ext cx="2540000" cy="1524000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="50800"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:prstDash val="solid"/></a:ln></p:spPr>',
        '<p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>',
        '<a:p><a:pPr marL="0" indent="0" algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>',
        '<a:endParaRPr sz="1200" b="0" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:endParaRPr></a:p></p:txBody></p:sp>',
      ].join(""),
    );
  });

  it("shape: absent fill and stroke are written explicitly as a:noFill", async () => {
    const xml = await shapeTree(oneShape({}));
    expect(xml).toContain("<a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>");
    expect(xml).not.toContain("p:style");
    expect(xml).not.toContain("p:txBody");
  });

  it("shape: geometry and dash go through lookup tables with the spec values", () => {
    expect(GEOMETRY_PRESETS).toEqual({ rect: "rect" });
    expect(DASH_PRESETS).toEqual({ solid: "solid", dash: "dash", dot: "sysDot" });
  });

  it("shape: units: EMU for lengths, 60000ths of a degree, hundredths of a point, thousandths of a percent", async () => {
    const xml = await shapeTree(
      oneShape({
        x: 0.01,
        y: -5.5,
        w: 100.25,
        h: 0.5,
        rotation: 359.99,
        fill: { color: "#ABCDEF", opacity: 0.01 },
        stroke: { color: "#000000", width: 0.25 },
        text: {
          inset: { l: 1, t: 2, r: 3, b: 4.5 },
          paragraphs: [
            {
              lineSpacing: 2.55,
              spaceBefore: 0.5,
              spaceAfter: 1584,
              runs: [{ ...RUN, size: 10.5, text: "x" }],
            },
          ],
        },
      }),
    );
    expect(xml).toContain(
      '<a:xfrm rot="21599400"><a:off x="127" y="-69850"/><a:ext cx="1273175" cy="6350"/></a:xfrm>',
    );
    expect(xml).toContain('<a:srgbClr val="ABCDEF"><a:alpha val="1000"/></a:srgbClr>');
    expect(xml).toContain('<a:ln w="3175">');
    expect(xml).toContain('lIns="12700" tIns="25400" rIns="38100" bIns="57150"');
    expect(xml).toContain(
      '<a:lnSpc><a:spcPct val="255000"/></a:lnSpc><a:spcBef><a:spcPts val="50"/></a:spcBef><a:spcAft><a:spcPts val="158400"/></a:spcAft>',
    );
    expect(xml).toContain('<a:rPr sz="1050"');
  });

  it("shape: a list paragraph has lvl, marL = 24 × (level + 1) pt, indent −24 pt and the first run's font as bullet font", async () => {
    const xml = await shapeTree(
      oneShape({
        text: {
          paragraphs: [
            {
              list: "number",
              level: 8,
              runs: [
                { ...RUN, font: "Georgia", text: "a" },
                { ...RUN, text: "b" },
              ],
            },
          ],
        },
      }),
    );
    expect(xml).toContain(
      '<a:pPr marL="2743200" lvl="8" indent="-304800" algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buFont typeface="Georgia"/><a:buAutoNum type="arabicPeriod"/></a:pPr>',
    );
  });

  it("shape: each \\n splits a run with a:br carrying the same properties; empty pieces are not written", async () => {
    const xml = await shapeTree(
      oneShape({
        text: { paragraphs: [{ runs: [{ ...RUN, italic: true, text: "\nA\n\nB\n" }] }] },
      }),
    );
    const rPr =
      '<a:rPr sz="1200" b="0" i="1" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="112233"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr>';
    const br = `<a:br>${rPr}</a:br>`;
    expect(xml).toContain(
      `</a:pPr>${br}<a:r>${rPr}<a:t>A</a:t></a:r>${br}${br}<a:r>${rPr}<a:t>B</a:t></a:r>${br}<a:endParaRPr`,
    );
  });

  it("shape: an empty paragraph has no a:r and keeps its run properties in a:endParaRPr", async () => {
    const xml = await shapeTree(
      oneShape({ text: { paragraphs: [{ runs: [{ ...RUN, bold: true, text: "" }] }] } }),
    );
    expect(xml).toContain(
      '<a:buNone/></a:pPr><a:endParaRPr sz="1200" b="1" i="0" u="none" strike="noStrike">',
    );
    expect(xml).not.toContain("<a:r>");
  });

  it("shape: links: URL through an external relationship, slide through ppaction://hlinksldjump; both keep the run color", async () => {
    const xml = await shapeTree(
      oneShape({
        text: {
          paragraphs: [
            {
              runs: [
                { ...RUN, text: "web", link: { url: "mailto:team@example.com" } },
                { ...RUN, text: "slide", link: { slide: "s2" } },
                { ...RUN, text: "again", bold: true, link: { url: "mailto:team@example.com" } },
              ],
            },
          ],
        },
      }),
    );
    const color =
      '<a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst>';
    expect(xml).toContain(
      `<a:hlinkClick r:id="rId2">${color}</a:hlinkClick></a:rPr><a:t>web</a:t>`,
    );
    expect(xml).toContain(
      `<a:hlinkClick r:id="rId3" action="ppaction://hlinksldjump">${color}</a:hlinkClick></a:rPr><a:t>slide</a:t>`,
    );
    // The same URL reuses its relationship.
    expect(xml).toContain(
      `<a:hlinkClick r:id="rId2">${color}</a:hlinkClick></a:rPr><a:t>again</a:t>`,
    );
  });

  it("shape: a shape without role is not a placeholder", async () => {
    const xml = await shapeTree(
      oneShape({ text: { paragraphs: [{ runs: [{ ...RUN, text: "x" }] }] } }),
    );
    expect(xml).toContain(
      '<p:nvSpPr><p:cNvPr id="2" name="lilydeck:e1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>',
    );
  });
});
