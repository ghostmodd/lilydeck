import { describe, expect, it } from "vitest";
import { fixtureStore, storeWith } from "../../../test/support/export.ts";
import { makePng } from "../../../test/support/png.ts";
import { partText, readPackage } from "../../../test/support/pptx.ts";
import type { AssetStore } from "../../assets/types.ts";
import { createDeck } from "../../create_deck.ts";
import { exportPptx } from "../../export/index.ts";
import type { Deck } from "../../schema/deck.ts";
import reference from "./fixtures/with_assets.deck.json" with { type: "json" };

async function exported(deck: Deck, store: AssetStore): Promise<Map<string, Uint8Array>> {
  const result = await exportPptx(deck, store);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return readPackage(result.value);
}

function shapeTree(xml: string): string {
  return xml.slice(xml.indexOf("</p:grpSpPr>") + "</p:grpSpPr>".length, xml.indexOf("</p:spTree>"));
}

describe("image: export (features/image.md, Экспорт)", () => {
  it("image: the shape tree of the reference deck with assets is the expected XML", async () => {
    const parts = await exported(structuredClone(reference) as Deck, await fixtureStore());
    expect(shapeTree(partText(parts, "ppt/slides/slide1.xml"))).toBe(
      [
        "<p:sp>",
        '<p:nvSpPr><p:cNvPr id="2" name="lilydeck:e1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>',
        '<p:spPr><a:xfrm><a:off x="609600" y="203200"/><a:ext cx="10972800" cy="508000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>',
        '<p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>',
        '<a:p><a:pPr marL="0" indent="0" algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>',
        '<a:r><a:rPr sz="2400" b="1" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>Images with real assets</a:t></a:r>',
        '<a:endParaRPr sz="2400" b="1" i="0" u="none" strike="noStrike"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:endParaRPr></a:p></p:txBody></p:sp>',
        "<p:pic>",
        '<p:nvPicPr><p:cNvPr id="3" name="lilydeck:e2" descr="Four colored quadrants"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>',
        '<p:blipFill><a:blip r:embed="rId2"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></p:blipFill>',
        '<p:spPr><a:xfrm><a:off x="609600" y="1016000"/><a:ext cx="3048000" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>',
        "<p:pic>",
        '<p:nvPicPr><p:cNvPr id="4" name="lilydeck:e3"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>',
        '<p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="25000" t="0" r="25000" b="0"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>',
        '<p:spPr><a:xfrm><a:off x="4267200" y="1016000"/><a:ext cx="1524000" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>',
        "<p:pic>",
        '<p:nvPicPr><p:cNvPr id="5" name="lilydeck:e4"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>',
        '<p:blipFill><a:blip r:embed="rId2"><a:alphaModFix amt="60000"/></a:blip><a:srcRect/><a:stretch><a:fillRect/></a:stretch></p:blipFill>',
        '<p:spPr><a:xfrm rot="900000"><a:off x="6400800" y="1016000"/><a:ext cx="2032000" cy="1270000"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom></p:spPr></p:pic>',
        "<p:pic>",
        '<p:nvPicPr><p:cNvPr id="6" name="lilydeck:e5"><a:hlinkClick r:id="rId3"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick></p:cNvPr><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>',
        '<p:blipFill><a:blip r:embed="rId2"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></p:blipFill>',
        '<p:spPr><a:xfrm flipH="1" flipV="1"><a:off x="9042400" y="1016000"/><a:ext cx="2032000" cy="1270000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>',
        "<p:pic>",
        '<p:nvPicPr><p:cNvPr id="7" name="lilydeck:e6"><a:hlinkClick r:id="rId4" action="ppaction://hlinksldjump"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick></p:cNvPr><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>',
        '<p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="0" t="20000" r="0" b="20000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>',
        '<p:spPr><a:xfrm><a:off x="609600" y="3556000"/><a:ext cx="3048000" cy="1143000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>',
      ].join(""),
    );
  });

  it("image: the media part holds the store bytes unchanged", async () => {
    const parts = await exported(structuredClone(reference) as Deck, await fixtureStore());
    const store = await fixtureStore();
    for (const id of Object.keys(reference.assets)) {
      expect(parts.get(`ppt/media/${id}.png`)).toEqual(await store.get(id));
    }
  });

  it("image: a deck with one picture on 40 slides gives a pptx with one media part", async () => {
    const { store, refs } = await storeWith([makePng(2, 2, () => [10, 20, 30])]);
    const ref = refs[0]!;
    const deck = createDeck();
    deck.assets[ref.id] = ref.meta;
    for (let i = 1; i <= 40; i++) {
      deck.slides.push({
        id: `s${i}`,
        background: i % 2 === 0 ? { image: ref.id } : { color: "#FFFFFF" },
        elements: [
          { id: `e${2 * i - 1}`, type: "image", x: 0, y: 0, w: 100, h: 100, asset: ref.id },
          { id: `e${2 * i}`, type: "image", x: 200, y: 0, w: 50, h: 50, asset: ref.id },
        ],
      });
    }
    const parts = await exported(deck, store);
    expect([...parts.keys()].filter((name) => name.startsWith("ppt/media/"))).toEqual([
      `ppt/media/${ref.id}.png`,
    ]);
    // Every slide relates to the one part once.
    expect(
      partText(parts, "ppt/slides/_rels/slide40.xml.rels").match(/relationships\/image"/g),
    ).toHaveLength(1);
  });

  it("image: opacity 1 writes no a:alphaModFix and no crop writes an empty a:srcRect", async () => {
    const parts = await exported(structuredClone(reference) as Deck, await fixtureStore());
    const tree = shapeTree(partText(parts, "ppt/slides/slide1.xml"));
    expect(tree.match(/<a:alphaModFix/g)).toHaveLength(1);
    expect(tree).toContain('<a:blip r:embed="rId2"/><a:srcRect/>');
  });
});
