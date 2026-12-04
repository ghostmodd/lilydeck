/**
 * 05-import.md: "Разворачивание наследования" (placeholders, text properties, colors,
 * fonts, background), "Декор макета и мастера", "Группы".
 */
import { describe, expect, it } from "vitest";
import type { Element } from "../../src/features/index.ts";
import { makePng } from "../support/png.ts";
import {
  buildPptx,
  grpSp,
  importOk,
  importTree,
  para,
  pic,
  run,
  scheme,
  solid,
  sp,
  txBody,
  type PptxSpec,
} from "../support/pptx_builder.ts";

const PNG = makePng(6, 3, () => [200, 10, 10]);

function shape(element: Element | undefined) {
  if (element?.type !== "shape") throw new Error(`not a shape: ${JSON.stringify(element)}`);
  return element;
}
const firstRun = (element: Element | undefined) => shape(element).text?.paragraphs[0]?.runs[0];

/** A shape with one run of `value` without any run properties. */
const plain = (value: string, extra: Parameters<typeof sp>[0] = {}) =>
  sp({ txBody: txBody(para(`<a:r><a:t>${value}</a:t></a:r>`)), ...extra });

const MASTER_TITLE =
  '<p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400" b="1">' +
  '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>' +
  '<p:bodyStyle><a:lvl1pPr><a:buChar char="•"/><a:defRPr sz="2800"/></a:lvl1pPr><a:lvl2pPr><a:buAutoNum type="arabicPeriod"/><a:defRPr sz="2400"/></a:lvl2pPr></p:bodyStyle>' +
  '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1000"/></a:lvl1pPr></p:otherStyle>';

const masterSpec = (extra: Partial<PptxSpec> = {}): Partial<PptxSpec> => ({
  master: {
    tree:
      sp({
        id: 2,
        ph: '<p:ph type="title"/>',
        box: { x: 50, y: 30, w: 860, h: 80 },
        txBody: txBody("<a:p/>", '<a:bodyPr anchor="b" lIns="0"/>'),
      }) +
      sp({
        id: 3,
        ph: '<p:ph type="body" idx="1"/>',
        box: { x: 50, y: 130, w: 860, h: 380 },
        txBody: txBody("<a:p/>"),
      }),
    txStyles: MASTER_TITLE,
  },
  layout: {
    tree:
      sp({ id: 2, ph: '<p:ph type="ctrTitle"/>', box: null, spPr: "", txBody: txBody("<a:p/>") }) +
      sp({ id: 3, ph: '<p:ph idx="1"/>', box: null, spPr: "", txBody: txBody("<a:p/>") }) +
      sp({
        id: 4,
        ph: '<p:ph type="body" idx="2"/>',
        box: { x: 500, y: 130, w: 400, h: 300 },
        txBody: txBody("<a:p/>"),
      }),
  },
  ...extra,
});

describe("05 inheritance: placeholders", () => {
  it("05 acceptance: font size, color and rectangle defined only in the master import with the master's values", async () => {
    const tree = plain("Title", { ph: '<p:ph type="title"/>', box: null, spPr: "" });
    const { elements, codes } = await importTree(tree, masterSpec());
    expect(codes).toEqual([]);
    expect(elements[0]).toEqual({
      id: "e1",
      type: "shape",
      geometry: "rect",
      x: 50,
      y: 30,
      w: 860,
      h: 80,
      role: "title",
      text: {
        valign: "bottom",
        inset: { l: 0, t: 3.6, r: 7.2, b: 3.6 },
        paragraphs: [
          {
            align: "center",
            runs: [{ text: "Title", font: "Georgia", size: 44, color: "#4472C4", bold: true }],
          },
        ],
      },
    });
  });

  it("05 placeholders: slide matches the layout by index, else by type; the layout matches the master by type", async () => {
    const tree =
      plain("second body", { id: 2, ph: '<p:ph type="body" idx="2"/>', box: null, spPr: "" }) +
      plain("first body", { id: 3, ph: '<p:ph idx="1"/>', box: null, spPr: "" });
    const { elements } = await importTree(tree, masterSpec());
    expect(shape(elements[0])).toMatchObject({ x: 500, y: 130, w: 400, h: 300, role: "body" });
    expect(shape(elements[1])).toMatchObject({ x: 50, y: 130, w: 860, h: 380, role: "body" });
    // Body style of the master: bullet and 28 pt at level 0.
    expect(shape(elements[1]).text?.paragraphs[0]).toMatchObject({
      list: "bullet",
      runs: [{ size: 28 }],
    });
  });

  it("05 text: level properties come from the level's sources (lvl2 of the master body style)", async () => {
    const tree = sp({
      ph: '<p:ph idx="1"/>',
      box: null,
      spPr: "",
      txBody: txBody(para("<a:r><a:t>two</a:t></a:r>", '<a:pPr lvl="1"/>')),
    });
    const { elements } = await importTree(tree, masterSpec());
    expect(shape(elements[0]).text?.paragraphs[0]).toMatchObject({
      list: "number",
      level: 1,
      runs: [{ size: 24 }],
    });
  });

  it("05 text: run and paragraph properties win over the shape list style, which wins over the layout and master", async () => {
    const tree = sp({
      ph: '<p:ph type="title"/>',
      box: null,
      spPr: "",
      txBody:
        '<a:bodyPr/><a:lstStyle><a:lvl1pPr algn="r"><a:defRPr sz="3000"/></a:lvl1pPr></a:lstStyle>' +
        para('<a:r><a:rPr sz="1200"/><a:t>a</a:t></a:r><a:r><a:t>b</a:t></a:r>'),
    });
    const { elements } = await importTree(tree, masterSpec());
    expect(shape(elements[0]).text?.paragraphs[0]).toMatchObject({
      align: "right",
      runs: [
        { text: "a", size: 12 },
        { text: "b", size: 30 },
      ],
    });
  });

  it("05 text, V5: a non-placeholder shape takes the presentation default style before the master other style", async () => {
    const withDefault = await importTree(
      plain("x"),
      masterSpec({ defaultTextStyle: '<a:lvl1pPr><a:defRPr sz="2000"/></a:lvl1pPr>' }),
    );
    expect(firstRun(withDefault.elements[0])?.size).toBe(20);
    const withoutSize = await importTree(
      plain("x"),
      masterSpec({ defaultTextStyle: '<a:lvl1pPr><a:defRPr b="1"/></a:lvl1pPr>' }),
    );
    expect(firstRun(withoutSize.elements[0])).toMatchObject({ size: 10, bold: true });
  });

  it("05 text: built-in values are size 18, black, the theme minor font, left, no bullet", async () => {
    const { elements } = await importTree(plain("x"));
    expect(shape(elements[0]).text?.paragraphs[0]).toEqual({
      runs: [{ text: "x", font: "Verdana", size: 18, color: "#000000" }],
    });
  });

  it("05 text: the font color of p:style is used when no other source sets one", async () => {
    const style =
      '<p:style><a:lnRef idx="0"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="0"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>';
    const { elements } = await importTree(plain("x", { style }));
    expect(firstRun(elements[0])?.color).toBe("#FFFFFF");
  });

  it("05 geometry: a placeholder without a rectangle in any source is dropped with import/element-dropped", async () => {
    const tree = plain("x", { ph: '<p:ph type="pic" idx="9"/>', box: null, spPr: "" });
    const { elements, codes } = await importTree(tree, masterSpec());
    expect(elements).toEqual([]);
    expect(codes).toEqual(["import/element-dropped /slides/0"]);
  });
});

describe("05 inheritance: colors", () => {
  const fillOf = async (fill: string, extra: Partial<PptxSpec> & { slide?: object } = {}) => {
    const { elements, codes } = await importTree(
      sp({ spPr: `<a:prstGeom prst="rect"/>${fill}` }),
      extra,
    );
    return { fill: shape(elements[0]).fill, codes };
  };

  it("05 colors: explicit RGB as is", async () => {
    expect((await fillOf(solid("a1b2c3"))).fill).toEqual({ color: "#A1B2C3" });
  });

  it("05 colors: scheme colors go through the master color map with layout and slide overrides", async () => {
    expect((await fillOf(scheme("tx2"))).fill).toEqual({ color: "#1F2933" });
    const override =
      '<p:clrMapOvr><a:overrideClrMapping bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:clrMapOvr>';
    expect((await fillOf(scheme("tx2"), { slide: { after: override } })).fill).toEqual({
      color: "#F5F7FA",
    });
    expect((await fillOf(scheme("tx1"), { layout: { after: override } })).fill).toEqual({
      color: "#FFFFFF",
    });
  });

  it("05 colors: system color uses its stored value; preset colors use the ECMA table", async () => {
    expect(
      (await fillOf('<a:solidFill><a:sysClr val="windowText" lastClr="123456"/></a:solidFill>'))
        .fill,
    ).toEqual({ color: "#123456" });
    expect((await fillOf('<a:solidFill><a:prstClr val="dkBlue"/></a:solidFill>')).fill).toEqual({
      color: "#00008B",
    });
    expect((await fillOf('<a:solidFill><a:prstClr val="ltGray"/></a:solidFill>')).fill).toEqual({
      color: "#D3D3D3",
    });
  });

  it("05 colors: HSL and linear RGB are converted to RGB", async () => {
    expect(
      (await fillOf('<a:solidFill><a:hslClr hue="0" sat="100000" lum="50000"/></a:solidFill>'))
        .fill,
    ).toEqual({ color: "#FF0000" });
    expect(
      (await fillOf('<a:solidFill><a:scrgbClr r="0" g="100000" b="0"/></a:solidFill>')).fill,
    ).toEqual({ color: "#00FF00" });
  });

  it("05 colors: alpha becomes opacity; lumMod, lumOff, tint, shade are applied", async () => {
    expect((await fillOf(solid("FF0000", '<a:alpha val="40000"/>'))).fill).toEqual({
      color: "#FF0000",
      opacity: 0.4,
    });
    expect(
      (await fillOf(solid("808080", '<a:lumMod val="50000"/><a:lumOff val="50000"/>'))).fill,
    ).toEqual({ color: "#C0C0C0" });
    expect((await fillOf(solid("FF0000", '<a:shade val="0"/>'))).fill).toEqual({
      color: "#000000",
    });
    expect((await fillOf(solid("000000", '<a:tint val="0"/>'))).fill).toEqual({ color: "#FFFFFF" });
  });

  it("05 colors: other modifiers are ignored with import/color-fallback", async () => {
    const { fill, codes } = await fillOf(solid("FF0000", '<a:satMod val="120000"/>'));
    expect(fill).toEqual({ color: "#FF0000" });
    expect(codes).toEqual(["import/color-fallback /slides/0/elements/0"]);
  });

  it("05 colors: an unresolvable color is #000000 with import/color-fallback", async () => {
    const { fill, codes } = await fillOf(scheme("accent1"), { themeElements: null });
    expect(fill).toEqual({ color: "#000000" });
    expect(codes).toContain("import/color-fallback /slides/0/elements/0");
  });
});

describe("05 inheritance: fonts", () => {
  it("05 fonts: theme references are replaced by the theme's names", async () => {
    const tree = sp({
      txBody: txBody(
        para(
          run("a", "", '<a:latin typeface="+mj-lt"/>') +
            run("b", "", '<a:latin typeface="+mn-lt"/>'),
        ),
      ),
    });
    const { elements } = await importTree(tree);
    expect(shape(elements[0]).text?.paragraphs[0]?.runs.map((r) => r.font)).toEqual([
      "Georgia",
      "Verdana",
    ]);
  });

  it("05 fonts: a name outside the schema is cleaned, an empty result becomes Arial, with import/text-degraded", async () => {
    const tree = sp({
      txBody: txBody(
        para(
          run("a", "", '<a:latin typeface="Font@Name!"/>') +
            run("b", "", '<a:latin typeface="@@@"/>'),
        ),
      ),
    });
    const { elements, codes } = await importTree(tree);
    expect(shape(elements[0]).text?.paragraphs[0]?.runs.map((r) => r.font)).toEqual([
      "FontName",
      "Arial",
    ]);
    expect(codes).toEqual(["import/text-degraded /slides/0/elements/0"]);
  });
});

describe("05 inheritance: background", () => {
  const bgPr = (fill: string) => `<p:bg><p:bgPr>${fill}<a:effectLst/></p:bgPr></p:bg>`;
  const background = async (spec: Partial<PptxSpec> & { slide?: object }) => {
    const imported = await importTree("", spec);
    return {
      background: imported.deck.slides[0]?.background,
      codes: imported.codes,
      deck: imported.deck,
    };
  };

  it("05 background: from the first source that defines it: slide, layout, master", async () => {
    const all = {
      slide: { bg: bgPr(solid("111111")) },
      layout: { bg: bgPr(solid("222222")) },
      master: { bg: bgPr(solid("333333")) },
    };
    expect((await background(all)).background).toEqual({ color: "#111111" });
    expect((await background({ layout: all.layout, master: all.master })).background).toEqual({
      color: "#222222",
    });
    expect((await background({ master: all.master })).background).toEqual({ color: "#333333" });
  });

  it("05 background: none anywhere gives #FFFFFF", async () => {
    expect((await background({})).background).toEqual({ color: "#FFFFFF" });
  });

  it("05 background: a gradient gives its first stop with import/fill-degraded", async () => {
    const gradient =
      '<a:gradFill><a:gsLst><a:gs pos="100000"><a:srgbClr val="00FF00"/></a:gs><a:gs pos="0"><a:srgbClr val="0000FF"/></a:gs></a:gsLst></a:gradFill>';
    const result = await background({ slide: { bg: bgPr(gradient) } });
    expect(result.background).toEqual({ color: "#0000FF" });
    expect(result.codes).toEqual(["import/fill-degraded /slides/0"]);
  });

  it("05 background: a theme background reference gives the color of the reference", async () => {
    const result = await background({
      slide: { bg: '<p:bg><p:bgRef idx="1001"><a:schemeClr val="accent2"/></p:bgRef></p:bg>' },
    });
    expect(result.background).toEqual({ color: "#ED7D31" });
  });

  it("05 background: a picture gives an asset; a picture that fails the gate gives #FFFFFF with import/fill-degraded", async () => {
    const picture =
      '<a:blipFill><a:blip r:embed="rIdB"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>';
    const ok = await background({
      slide: {
        bg: bgPr(picture),
        rels: [{ id: "rIdB", type: "image", target: "../media/bg.png" }],
      },
      parts: [{ name: "ppt/media/bg.png", data: PNG }],
    });
    expect(ok.background).toMatchObject({ image: Object.keys(ok.deck.assets)[0] });
    const bad = await background({
      slide: {
        bg: bgPr(picture),
        rels: [{ id: "rIdB", type: "image", target: "../media/bg.png" }],
      },
      parts: [{ name: "ppt/media/bg.png", data: new Uint8Array([1, 2, 3, 4]) }],
    });
    expect(bad.background).toEqual({ color: "#FFFFFF" });
    expect(bad.codes).toEqual(["import/fill-degraded /slides/0"]);
  });
});

describe("05 decor of the layout and the master", () => {
  const logo = pic({ embed: "rIdLogo", box: { x: 880, y: 470, w: 60, h: 30 } });
  const masterWithLogo = {
    tree: logo + sp({ id: 5, ph: '<p:ph type="title"/>', txBody: txBody(para(run("prompt"))) }),
    rels: [{ id: "rIdLogo", type: "image", target: "../media/logo.png" }],
  };

  it("05 acceptance: a logo in the master on three slides gives three image elements and one asset", async () => {
    const slide = { tree: plain("x") };
    const { deck } = await importOk(
      buildPptx({
        master: masterWithLogo,
        slides: [slide, slide, slide],
        parts: [{ name: "ppt/media/logo.png", data: PNG }],
      }),
    );
    expect(Object.keys(deck.assets)).toHaveLength(1);
    expect(deck.slides.map((s) => s.elements.map((e) => e.type))).toEqual([
      ["image", "shape"],
      ["image", "shape"],
      ["image", "shape"],
    ]);
  });

  it("05 decor: order is master, layout, slide; placeholders of the master and layout are not copied", async () => {
    const { deck } = await importOk(
      buildPptx({
        master: masterWithLogo,
        layout: { tree: plain("layout decor") },
        slides: [{ tree: plain("slide") }],
        parts: [{ name: "ppt/media/logo.png", data: PNG }],
      }),
    );
    const elements = deck.slides[0]?.elements ?? [];
    expect(
      elements.map((e) => (e.type === "shape" ? e.text?.paragraphs[0]?.runs[0]?.text : e.type)),
    ).toEqual(["image", "layout decor", "slide"]);
  });

  it("05 decor: master shapes are skipped when the layout or the slide turns them off", async () => {
    const parts = [{ name: "ppt/media/logo.png", data: PNG }];
    const layoutOff = await importOk(
      buildPptx({
        master: masterWithLogo,
        layout: { attrs: 'showMasterSp="0"' },
        slides: [{ tree: "" }],
        parts,
      }),
    );
    expect(layoutOff.deck.slides[0]?.elements).toEqual([]);
    const slideOff = await importOk(
      buildPptx({
        master: masterWithLogo,
        slides: [{ tree: "", attrs: 'showMasterSp="0"' }],
        parts,
      }),
    );
    expect(slideOff.deck.slides[0]?.elements).toEqual([]);
  });
});

describe("05 groups", () => {
  it("05 acceptance: a rotated and flipped group of two shapes gives two elements where PowerPoint shows them", async () => {
    const group = grpSp(
      {
        box: { x: 100, y: 100, w: 200, h: 100, rot: 90, flipH: true },
        child: { x: 0, y: 0, w: 400, h: 200 },
      },
      plain("A", { id: 11, box: { x: 0, y: 0, w: 200, h: 100 } }) +
        plain("B", { id: 12, box: { x: 200, y: 100, w: 200, h: 100, rot: 30 } }),
    );
    const { elements, codes } = await importTree(group);
    expect(codes).toEqual(["import/group-flattened /slides/0"]);
    expect(elements.map((e) => ({ ...e, text: undefined }))).toEqual([
      {
        id: "e1",
        type: "shape",
        geometry: "rect",
        x: 175,
        y: 175,
        w: 100,
        h: 50,
        rotation: 90,
        flipH: true,
        text: undefined,
      },
      {
        id: "e2",
        type: "shape",
        geometry: "rect",
        x: 125,
        y: 75,
        w: 100,
        h: 50,
        rotation: 60,
        flipH: true,
        text: undefined,
      },
    ]);
  });

  it("05 groups: nested groups are flattened recursively, one diagnostic per group", async () => {
    const inner = grpSp(
      { box: { x: 0, y: 0, w: 100, h: 100 }, child: { x: 0, y: 0, w: 50, h: 50 } },
      plain("x", { box: { x: 10, y: 10, w: 10, h: 10 } }),
    );
    const outer = grpSp(
      { box: { x: 100, y: 100, w: 200, h: 200 }, child: { x: 0, y: 0, w: 100, h: 100 } },
      inner,
    );
    const { elements, codes } = await importTree(outer);
    expect(codes).toEqual(["import/group-flattened /slides/0", "import/group-flattened /slides/0"]);
    expect(shape(elements[0])).toMatchObject({ x: 140, y: 140, w: 40, h: 40 });
  });

  it("05 groups: with both flips a child keeps the sum of rotations and toggles both flips", async () => {
    const group = grpSp(
      {
        box: { x: 0, y: 0, w: 100, h: 100, rot: 10, flipH: true, flipV: true },
        child: { x: 0, y: 0, w: 100, h: 100 },
      },
      plain("x", { box: { x: 0, y: 0, w: 50, h: 50, rot: 20 } }),
    );
    const { elements } = await importTree(group);
    expect(shape(elements[0])).toMatchObject({ rotation: 30, flipH: true, flipV: true });
  });
});
