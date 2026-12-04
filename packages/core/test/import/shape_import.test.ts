/**
 * features/shape.md, "Импорт": one hand-made pptx per row of both tables, release 0.1
 * subset (only `rect`; other geometries per S13; lines dropped until stage 5).
 */
import { describe, expect, it } from "vitest";
import type { Element } from "../../src/features/index.ts";
import * as contract from "../../src/import/contract.ts";
import { importTree, para, run, scheme, solid, sp, txBody } from "../support/pptx_builder.ts";

function shape(element: Element | undefined) {
  if (element?.type !== "shape") throw new Error(`not a shape: ${JSON.stringify(element)}`);
  return element;
}

const textBody = (content = run("text")) => txBody(para(content));
const E0 = "/slides/0/elements/0";

describe("shape.md import: shapes", () => {
  it("shape import: p:sp with the supported geometry gives shape", async () => {
    const { elements, codes } = await importTree(
      sp({ spPr: `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid("FF0000")}` }),
    );
    expect(elements).toEqual([
      {
        id: "e1",
        type: "shape",
        geometry: "rect",
        x: 10,
        y: 20,
        w: 100,
        h: 50,
        fill: { color: "#FF0000" },
      },
    ]);
    expect(codes).toEqual([]);
  });

  it("CR3: the DrawingML readers (fill, line, effects, text) come from import/contract.ts", () => {
    for (const reader of [
      contract.readShapeFill,
      contract.readStroke,
      contract.reportEffects,
      contract.readTextBody,
    ]) {
      expect(typeof reader).toBe("function");
    }
  });

  it("shape import: rotation and flips are kept", async () => {
    const { elements } = await importTree(
      sp({
        box: { x: 0, y: 0, w: 10, h: 10, rot: 45.5, flipH: true, flipV: true },
        txBody: textBody(),
      }),
    );
    expect(shape(elements[0])).toMatchObject({ rotation: 45.5, flipH: true, flipV: true });
  });

  it("shape import, 0.1: leftArrow and other geometries with text become rect with import/geometry-degraded", async () => {
    for (const prst of ["leftArrow", "ellipse", "roundRect"]) {
      const { elements, codes } = await importTree(
        sp({ spPr: `<a:prstGeom prst="${prst}"/>`, txBody: textBody() }),
      );
      expect(shape(elements[0]).geometry).toBe("rect");
      expect(codes).toEqual([`import/geometry-degraded ${E0}`]);
    }
  });

  it("shape import: a custom path with text becomes rect with import/geometry-degraded", async () => {
    const { elements, codes } = await importTree(
      sp({ spPr: "<a:custGeom><a:pathLst/></a:custGeom>", txBody: textBody() }),
    );
    expect(shape(elements[0]).geometry).toBe("rect");
    expect(codes).toEqual([`import/geometry-degraded ${E0}`]);
  });

  it("shape import: another geometry without text is dropped with import/element-dropped", async () => {
    const { elements, codes } = await importTree(
      sp({ spPr: `<a:prstGeom prst="ellipse"/>${solid("00FF00")}` }),
    );
    expect(elements).toEqual([]);
    expect(codes).toEqual(["import/element-dropped /slides/0"]);
  });

  it("shape import, 0.1: connectors (lines) are dropped with import/element-dropped", async () => {
    const { elements, diagnostics } = await importTree(
      sp({
        tag: "p:cxnSp",
        spPr: '<a:prstGeom prst="straightConnector1"/><a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>',
      }),
    );
    expect(elements).toEqual([]);
    expect(diagnostics.map((d) => [d.code, d.data?.["kind"]])).toEqual([
      ["import/element-dropped", "line"],
    ]);
  });

  it("shape import: adjustments different from the defaults are ignored with info import/geometry-degraded", async () => {
    const { diagnostics } = await importTree(
      sp({
        spPr: '<a:prstGeom prst="rect"><a:avLst><a:gd name="adj" fmla="val 5000"/></a:avLst></a:prstGeom>',
        txBody: textBody(),
      }),
    );
    expect(diagnostics.map((d) => [d.code, d.severity])).toEqual([
      ["import/geometry-degraded", "info"],
    ]);
  });

  it("shape import: a gradient fill gives its first stop with import/fill-degraded", async () => {
    const gradient =
      '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="112233"/></a:gs><a:gs pos="100000"><a:srgbClr val="FFFFFF"/></a:gs></a:gsLst></a:gradFill>';
    const { elements, codes } = await importTree(
      sp({ spPr: `${'<a:prstGeom prst="rect"/>'}${gradient}` }),
    );
    expect(shape(elements[0]).fill).toEqual({ color: "#112233" });
    expect(codes).toEqual([`import/fill-degraded ${E0}`]);
  });

  it("shape import: a pattern fill gives the foreground color with import/fill-degraded", async () => {
    const pattern =
      '<a:pattFill prst="pct5"><a:fgClr><a:srgbClr val="445566"/></a:fgClr><a:bgClr><a:srgbClr val="FFFFFF"/></a:bgClr></a:pattFill>';
    const { elements, codes } = await importTree(
      sp({ spPr: `<a:prstGeom prst="rect"/>${pattern}` }),
    );
    expect(shape(elements[0]).fill).toEqual({ color: "#445566" });
    expect(codes).toEqual([`import/fill-degraded ${E0}`]);
  });

  it("shape import: a picture fill with text gives #D9D9D9 with import/fill-degraded", async () => {
    const fill =
      '<a:blipFill><a:blip r:embed="rIdX"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>';
    const { elements, codes } = await importTree(
      sp({ spPr: `<a:prstGeom prst="rect"/>${fill}`, txBody: textBody() }),
    );
    expect(shape(elements[0]).fill).toEqual({ color: "#D9D9D9" });
    expect(codes).toEqual([`import/fill-degraded ${E0}`]);
  });

  it("shape acceptance: a shape in the PowerPoint default style (p:style) imports with explicit theme colors", async () => {
    const style =
      '<p:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef>' +
      '<a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>' +
      '<a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>';
    const { elements, codes } = await importTree(
      sp({ style, txBody: textBody("<a:r><a:t>styled</a:t></a:r>") }),
    );
    const element = shape(elements[0]);
    expect(element.fill).toEqual({ color: "#4472C4" });
    expect(element.stroke?.width).toBe(1);
    expect(element.stroke?.color).toMatch(/^#[0-9A-F]{6}$/);
    expect(element.stroke?.color).not.toBe("#4472C4");
    expect(element.text?.paragraphs[0]?.runs[0]?.color).toBe("#FFFFFF");
    expect(codes).toEqual([]);
  });

  it("shape import: explicit a:ln overrides the line of p:style", async () => {
    const style =
      '<p:style><a:lnRef idx="3"><a:schemeClr val="accent2"/></a:lnRef><a:fillRef idx="0"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"/></p:style>';
    const { elements } = await importTree(
      sp({ style, spPr: '<a:prstGeom prst="rect"/><a:ln w="38100"/>' }),
    );
    expect(shape(elements[0]).stroke).toEqual({ color: "#ED7D31", width: 3 });
    const noLine = await importTree(
      sp({ style, spPr: '<a:prstGeom prst="rect"/><a:ln><a:noFill/></a:ln>', txBody: textBody() }),
    );
    expect(shape(noLine.elements[0]).stroke).toBeUndefined();
  });

  it("shape import: line ends and compound lines are dropped with import/stroke-degraded", async () => {
    const ln =
      '<a:ln w="12700" cmpd="dbl"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln>';
    const { elements, codes } = await importTree(sp({ spPr: `<a:prstGeom prst="rect"/>${ln}` }));
    expect(shape(elements[0]).stroke).toEqual({ color: "#000000", width: 1 });
    expect(codes).toEqual([`import/stroke-degraded ${E0}`]);
  });

  it("shape import, 0.1: dash kinds other than solid are dropped with import/stroke-degraded (no dash field yet)", async () => {
    const ln = (dash: string) =>
      `<a:prstGeom prst="rect"/><a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:prstDash val="${dash}"/></a:ln>`;
    expect((await importTree(sp({ spPr: ln("solid") }))).codes).toEqual([]);
    for (const dash of ["dot", "sysDot", "lgDash"]) {
      expect((await importTree(sp({ spPr: ln(dash) }))).codes).toEqual([
        `import/stroke-degraded ${E0}`,
      ]);
    }
  });

  it("shape import: shadows, glow, reflection and 3D are dropped with import/effect-dropped", async () => {
    const shadow =
      '<a:effectLst><a:outerShdw blurRad="40000"><a:srgbClr val="000000"/></a:outerShdw></a:effectLst>';
    expect(
      (await importTree(sp({ spPr: `<a:prstGeom prst="rect"/>${solid("FF0000")}${shadow}` })))
        .codes,
    ).toEqual([`import/effect-dropped ${E0}`]);
    const style =
      '<p:style><a:lnRef idx="0"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="3"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"/></p:style>';
    expect((await importTree(sp({ style }))).codes).toEqual([`import/effect-dropped ${E0}`]);
  });

  it("shape import: zero-opacity fill and stroke are removed with import/value-clamped", async () => {
    const spPr = `<a:prstGeom prst="rect"/>${solid("FF0000", '<a:alpha val="0"/>')}<a:ln w="12700">${solid("000000", '<a:alpha val="0"/>')}</a:ln>`;
    const { elements, codes } = await importTree(sp({ spPr, txBody: textBody() }));
    expect(shape(elements[0]).fill).toBeUndefined();
    expect(shape(elements[0]).stroke).toBeUndefined();
    expect(codes).toEqual([`import/value-clamped ${E0}`]);
  });
});

describe("shape.md import: placeholders", () => {
  it("shape import: title and ctrTitle placeholders give role title", async () => {
    for (const type of ["title", "ctrTitle"]) {
      const { elements } = await importTree(
        sp({ ph: `<p:ph type="${type}"/>`, txBody: textBody() }),
      );
      expect(shape(elements[0]).role).toBe("title");
    }
  });

  it("shape import: body, subTitle and obj with text give role body", async () => {
    for (const ph of [
      '<p:ph type="body" idx="1"/>',
      '<p:ph type="subTitle" idx="1"/>',
      '<p:ph idx="1"/>',
    ]) {
      const { elements } = await importTree(sp({ ph, txBody: textBody() }));
      expect(shape(elements[0]).role).toBe("body");
    }
  });

  it("shape import: a second title on a slide becomes body (at most one title)", async () => {
    const { elements } = await importTree(
      sp({ id: 2, ph: '<p:ph type="title"/>', txBody: textBody() }) +
        sp({ id: 3, ph: '<p:ph type="ctrTitle"/>', txBody: textBody() }),
    );
    expect(elements.map((e) => shape(e).role)).toEqual(["title", "body"]);
  });

  it("shape import: date, footer and slide number placeholders are dropped with import/field-dropped", async () => {
    for (const type of ["dt", "ftr", "sldNum"]) {
      const { elements, codes } = await importTree(
        sp({ ph: `<p:ph type="${type}" idx="10"/>`, txBody: textBody() }),
      );
      expect(elements).toEqual([]);
      expect(codes).toEqual(["import/field-dropped /slides/0"]);
    }
  });

  it("shape import: an empty placeholder without text, fill and stroke is dropped without a diagnostic", async () => {
    const { elements, codes } = await importTree(
      sp({
        ph: '<p:ph idx="1"/>',
        box: null,
        spPr: "",
        txBody: txBody("<a:p><a:endParaRPr/></a:p>"),
      }),
    );
    expect(elements).toEqual([]);
    expect(codes).toEqual([]);
  });
});

describe("shape.md import: text", () => {
  const paragraphOf = async (content: string, pPr = "", bodyPr?: string) => {
    const { elements, codes } = await importTree(
      sp({ txBody: txBody(para(content, pPr), bodyPr) }),
    );
    return {
      paragraph: shape(elements[0]).text?.paragraphs[0],
      text: shape(elements[0]).text,
      codes,
    };
  };

  it("shape text: a:buChar • gives bullet, a:buAutoNum arabicPeriod gives number, with the level", async () => {
    expect(
      (await paragraphOf(run("a"), '<a:pPr lvl="2"><a:buChar char="•"/></a:pPr>')).paragraph,
    ).toMatchObject({ list: "bullet", level: 2 });
    expect(
      (await paragraphOf(run("a"), '<a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>')).paragraph,
    ).toMatchObject({ list: "number" });
  });

  it("shape text: a:buNone or no bullet in any source gives a plain paragraph without level", async () => {
    const { paragraph } = await paragraphOf(run("a"), '<a:pPr lvl="3"><a:buNone/></a:pPr>');
    expect(paragraph?.list).toBeUndefined();
    expect(paragraph?.level).toBeUndefined();
  });

  it("shape text: a numbering start is dropped with import/text-degraded", async () => {
    const result = await paragraphOf(
      run("a"),
      '<a:pPr><a:buAutoNum type="arabicPeriod" startAt="3"/></a:pPr>',
    );
    expect(result.paragraph?.list).toBe("number");
    expect(result.codes).toEqual([`import/text-degraded ${E0}`]);
  });

  it("shape text: other bullet characters, picture bullets and numbering schemes degrade with import/text-degraded", async () => {
    expect(await paragraphOf(run("a"), '<a:pPr><a:buChar char="–"/></a:pPr>')).toMatchObject({
      paragraph: { list: "bullet" },
      codes: [`import/text-degraded ${E0}`],
    });
    expect(
      await paragraphOf(run("a"), "<a:pPr><a:buBlip><a:blip/></a:buBlip></a:pPr>"),
    ).toMatchObject({ paragraph: { list: "bullet" }, codes: [`import/text-degraded ${E0}`] });
    expect(
      await paragraphOf(run("a"), '<a:pPr><a:buAutoNum type="romanUcPeriod"/></a:pPr>'),
    ).toMatchObject({ paragraph: { list: "number" }, codes: [`import/text-degraded ${E0}`] });
  });

  it("shape text: a:br becomes \\n in a run with the properties of the break; equal neighbours merge", async () => {
    const same = await paragraphOf(
      `${run("a", 'sz="1200"')}<a:br><a:rPr sz="1200"/></a:br>${run("b", 'sz="1200"')}`,
    );
    expect(same.paragraph?.runs).toEqual([
      { text: "a\nb", font: "Verdana", size: 12, color: "#000000" },
    ]);
    const bold = await paragraphOf(`${run("a", 'sz="1200"')}<a:br><a:rPr sz="1200" b="1"/></a:br>`);
    expect(bold.paragraph?.runs).toEqual([
      { text: "a", font: "Verdana", size: 12, color: "#000000" },
      { text: "\n", font: "Verdana", size: 12, color: "#000000", bold: true },
    ]);
  });

  it("shape text: an empty paragraph gives one empty run with the properties of a:endParaRPr", async () => {
    const { paragraph } = await paragraphOf('<a:endParaRPr sz="2400" b="1"/>');
    expect(paragraph?.runs).toEqual([
      { text: "", font: "Verdana", size: 24, color: "#000000", bold: true },
    ]);
  });

  it("shape text: normAutofit applies fontScale to sizes and lnSpcReduction to line spacing", async () => {
    const { paragraph } = await paragraphOf(
      run("a", 'sz="2000"'),
      "",
      '<a:bodyPr><a:normAutofit fontScale="50000" lnSpcReduction="20000"/></a:bodyPr>',
    );
    expect(paragraph).toMatchObject({ lineSpacing: 0.8, runs: [{ size: 10 }] });
  });

  it("shape text: indent of a paragraph without a list is dropped with import/text-degraded", async () => {
    const result = await paragraphOf(
      run("a"),
      '<a:pPr marL="457200" indent="-228600"><a:buNone/></a:pPr>',
    );
    expect(result.codes).toEqual([`import/text-degraded ${E0}`]);
  });

  it("shape text: line spacing in points becomes a factor of size × 1.2 of the first run", async () => {
    const { paragraph } = await paragraphOf(
      run("a", 'sz="2000"'),
      '<a:pPr><a:lnSpc><a:spcPts val="3600"/></a:lnSpc></a:pPr>',
    );
    expect(paragraph?.lineSpacing).toBe(1.5);
  });

  it("shape text: fields insert their cached text with import/field-dropped", async () => {
    const field = '<a:fld id="{1}" type="slidenum"><a:rPr/><a:t>7</a:t></a:fld>';
    const result = await paragraphOf(field);
    expect(result.paragraph?.runs[0]?.text).toBe("7");
    expect(result.codes).toEqual([`import/field-dropped ${E0}`]);
  });

  it("shape text: superscript, caps, spacing, highlight, columns, vertical text, tab stops degrade with import/text-degraded", async () => {
    for (const [content, pPr, bodyPr] of [
      [run("a", 'baseline="30000"'), "", undefined],
      [run("a", 'cap="small"'), "", undefined],
      [run("a", 'spc="300"'), "", undefined],
      [run("a", "", '<a:highlight><a:srgbClr val="FFFF00"/></a:highlight>'), "", undefined],
      [run("a"), "", '<a:bodyPr numCol="2"/>'],
      [run("a"), "", '<a:bodyPr vert="vert"/>'],
      [run("a"), '<a:pPr><a:tabLst><a:tab pos="914400" algn="l"/></a:tabLst></a:pPr>', undefined],
    ] as const) {
      expect((await paragraphOf(content, pPr, bodyPr)).codes).toEqual([
        `import/text-degraded ${E0}`,
      ]);
    }
  });

  it("shape text: text body properties: anchor, insets, wrap; alignment; spacing", async () => {
    const { text } = await paragraphOf(
      run("a", 'sz="1000"'),
      '<a:pPr algn="just"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:spcAft><a:spcPts val="1200"/></a:spcAft></a:pPr>',
      '<a:bodyPr anchor="ctr" wrap="none" lIns="0" tIns="12700" rIns="25400" bIns="38100"/>',
    );
    expect(text).toEqual({
      valign: "middle",
      wrap: false,
      inset: { l: 0, t: 1, r: 2, b: 3 },
      paragraphs: [
        {
          align: "justify",
          spaceBefore: 6,
          spaceAfter: 12,
          runs: [{ text: "a", font: "Verdana", size: 10, color: "#000000" }],
        },
      ],
    });
  });

  it("shape text: a link without the hlinkClr extension gets the theme link color and underline", async () => {
    const { elements } = await importTree(
      sp({ txBody: textBody(run("site", "", `${solid("FF0000")}<a:hlinkClick r:id="rIdH"/>`)) }),
      {
        slide: {
          rels: [{ id: "rIdH", type: "hyperlink", target: "https://example.com/", external: true }],
        },
      },
    );
    expect(shape(elements[0]).text?.paragraphs[0]?.runs[0]).toMatchObject({
      color: "#0563C1",
      underline: true,
      link: { url: "https://example.com/" },
    });
  });

  it("shape text: a link with the hlinkClr extension keeps the run color", async () => {
    const ext =
      '<a:hlinkClick r:id="rIdH"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}">' +
      '<ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst></a:hlinkClick>';
    const { elements } = await importTree(
      sp({ txBody: textBody(run("site", "", `${solid("FF0000")}${ext}`)) }),
      {
        slide: {
          rels: [{ id: "rIdH", type: "hyperlink", target: "mailto:a@b.c", external: true }],
        },
      },
    );
    expect(shape(elements[0]).text?.paragraphs[0]?.runs[0]).toEqual({
      text: "site",
      font: "Verdana",
      size: 18,
      color: "#FF0000",
      link: { url: "mailto:a@b.c" },
    });
  });

  it("shape text: a link with a disallowed scheme or action is dropped, the text stays, import/link-dropped", async () => {
    for (const [target, action] of [
      ["javascript:alert(1)", ""],
      ["file:///etc/passwd", ""],
      ["https://example.com/", ' action="ppaction://macro?name=Evil"'],
    ]) {
      const { elements, codes } = await importTree(
        sp({ txBody: textBody(run("site", "", `<a:hlinkClick r:id="rIdH"${action}/>`)) }),
        {
          slide: {
            rels: [{ id: "rIdH", type: "hyperlink", target: target as string, external: true }],
          },
        },
      );
      const runOut = shape(elements[0]).text?.paragraphs[0]?.runs[0];
      expect(runOut?.text).toBe("site");
      expect(runOut?.link).toBeUndefined();
      expect(codes).toEqual([`import/link-dropped ${E0}`]);
    }
  });

  it("S-L2: algn and anchor naming Object.prototype members are unknown values, not an internal error", async () => {
    for (const value of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const { text, codes } = await paragraphOf(
        run("a"),
        `<a:pPr algn="${value}"/>`,
        `<a:bodyPr anchor="${value}"/>`,
      );
      expect(text?.valign).toBeUndefined();
      expect(text?.paragraphs[0]?.align).toBeUndefined();
      expect(codes).toEqual([]);
    }
  });

  it("CR18: every alignment and anchor written by export reads back through the shared tables", async () => {
    for (const [algn, align] of [
      ["l", undefined],
      ["ctr", "center"],
      ["r", "right"],
      ["just", "justify"],
    ] as const) {
      const { paragraph } = await paragraphOf(run("a"), `<a:pPr algn="${algn}"/>`);
      expect(paragraph?.align).toBe(align);
    }
    for (const [anchor, valign] of [
      ["t", undefined],
      ["ctr", "middle"],
      ["b", "bottom"],
    ] as const) {
      const { text } = await paragraphOf(run("a"), "", `<a:bodyPr anchor="${anchor}"/>`);
      expect(text?.valign).toBe(valign);
    }
  });

  it("CR17: a malformed inset is ignored like a missing one, not cut to its leading digits", async () => {
    const { text } = await paragraphOf(run("a"), "", '<a:bodyPr lIns="12700abc" tIns="1.5e6"/>');
    expect(text?.inset).toBeUndefined();
  });

  it("shape text: scheme colors in runs resolve through the theme", async () => {
    const { elements } = await importTree(
      sp({ txBody: textBody(run("a", "", scheme("accent6"))) }),
    );
    expect(shape(elements[0]).text?.paragraphs[0]?.runs[0]?.color).toBe("#70AD47");
  });
});
