/**
 * 11-testing.md, "Вредоносные файлы" (rows beyond the archive and XML readers, which are
 * covered in src/internal/{zip,xml}), 08-security.md, and 05-import.md "Приведение к
 * ограничениям схемы": each row is a generated file with its expected code. Limits are
 * lowered through options instead of building huge files.
 */
import { describe, expect, it } from "vitest";
import type { Element } from "../../src/features/index.ts";
import { importPptx } from "../../src/import/index.ts";
import { validate } from "../../src/validate.ts";
import { tinyJpeg, pngHeader, PNG_SIGNATURE, pngChunk, concat } from "../support/images.ts";
import { makePng } from "../support/png.ts";
import {
  buildPptx,
  importError,
  importOk,
  importTree,
  para,
  pic,
  run,
  solid,
  sp,
  txBody,
} from "../support/pptx_builder.ts";

const PNG = makePng(4, 4, () => [1, 2, 3]);
const E0 = "/slides/0/elements/0";
const shapeText = (value: string, rPr = 'sz="1200"') =>
  sp({ txBody: txBody(para(run(value, rPr))) });

function shape(element: Element | undefined) {
  if (element?.type !== "shape") throw new Error(`not a shape: ${JSON.stringify(element)}`);
  return element;
}

const picturePptx = (data: Uint8Array, name = "image1.png") =>
  buildPptx({
    slides: [
      {
        tree: pic({ embed: "rIdP" }),
        rels: [{ id: "rIdP", type: "image", target: `../media/${name}` }],
      },
    ],
    parts: [{ name: `ppt/media/${name}`, data }],
  });

describe("11 malicious files: limits", () => {
  it("11 malicious: file larger than maxFileBytes gives limit/file-size", async () => {
    const bytes = buildPptx({ slides: [] });
    expect(await importError(bytes, { limits: { maxFileBytes: bytes.length - 1 } })).toEqual([
      "limit/file-size",
    ]);
  });

  it("11 malicious: more slides than maxSlides gives limit/slides", async () => {
    const bytes = buildPptx({ slides: [{ tree: "" }, { tree: "" }, { tree: "" }] });
    expect(await importError(bytes, { limits: { maxSlides: 2 } })).toEqual(["limit/slides"]);
  });

  it("11 malicious: more elements on a slide than maxElementsPerSlide gives limit/elements (decor included)", async () => {
    const bytes = buildPptx({
      master: { tree: shapeText("decor") },
      slides: [{ tree: shapeText("a") + shapeText("b") }],
    });
    expect(await importError(bytes, { limits: { maxElementsPerSlide: 2 } })).toEqual([
      "limit/elements",
    ]);
    expect(
      (await importOk(bytes, { limits: { maxElementsPerSlide: 3 } })).deck.slides[0]?.elements,
    ).toHaveLength(3);
  });

  it("08 limits: XML part size and depth limits apply to package parts", async () => {
    const bytes = buildPptx({ slides: [{ tree: shapeText("x".repeat(5000)) }] });
    expect(await importError(bytes, { limits: { maxXmlPartBytes: 2000 } })).toEqual([
      "limit/xml-size",
    ]);
    expect(await importError(bytes, { limits: { maxXmlDepth: 6 } })).toEqual(["limit/xml-depth"]);
  });

  it("08 limits: more namespace declarations in a slide part than maxXmlNamespaceDeclarations give limit/xml-namespaces", async () => {
    // 20 shapes declaring 5 prefixes each: 100 declarations in the slide part alone.
    let tree = "";
    for (let i = 0; i < 20; i++) {
      let attrs = "";
      for (let k = 0; k < 5; k++) attrs += ` xmlns:n${k}="urn:${i}:${k}"`;
      tree += sp({ id: i + 2, cNvPr: { attrs } });
    }
    const bytes = buildPptx({ slides: [{ tree }] });
    expect((await importOk(bytes)).deck.slides[0]?.elements).toHaveLength(20);
    const result = await importPptx(bytes, { limits: { maxXmlNamespaceDeclarations: 60 } });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toMatchObject([
      {
        code: "limit/xml-namespaces",
        severity: "error",
        data: { limit: 60, part: "ppt/slides/slide1.xml" },
      },
    ]);
  });

  it("08 limits: total uncompressed size counts only the parts actually read", async () => {
    const big = new Uint8Array(200_000).fill(7);
    const bytes = buildPptx({
      slides: [{ tree: "" }],
      parts: [{ name: "ppt/unused.bin", data: big }],
    });
    expect(
      (await importOk(bytes, { limits: { maxTotalUncompressedBytes: 100_000 } })).deck.slides,
    ).toHaveLength(1);
    const used = picturePptx(concat(PNG, new Uint8Array(150_000)));
    expect(await importError(used, { limits: { maxTotalUncompressedBytes: 100_000 } })).toEqual([
      "limit/uncompressed-size",
    ]);
  });

  it("08 XML: a DOCTYPE in a slide part gives import/xml-doctype", async () => {
    const doctype =
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>';
    const bytes = buildPptx({
      slides: [{ tree: "" }],
      parts: [{ name: "ppt/slides/slide1.xml", data: doctype }],
    });
    expect(await importError(bytes)).toEqual(["import/xml-doctype"]);
  });
});

describe("11 malicious files: content", () => {
  it("11 malicious: a truncated file is an import/ error, not an exception", async () => {
    const bytes = buildPptx({ slides: [{ tree: shapeText("x") }] });
    for (const length of [10, bytes.length >> 1, bytes.length - 5]) {
      const result = await importPptx(bytes.slice(0, length));
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.every(
          (d) => d.code.startsWith("import/") || d.code.startsWith("limit/"),
        ),
      ).toBe(true);
    }
  });

  it("11 malicious: a password-protected file (OLE signature) gives import/encrypted", async () => {
    const ole = new Uint8Array(4096);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(await importError(ole)).toEqual(["import/encrypted"]);
  });

  it("11 malicious: a PNG declaring 40000×40000 is replaced by the placeholder with import/image-placeholder", async () => {
    const huge = concat(
      PNG_SIGNATURE,
      pngHeader(40_000, 40_000),
      pngChunk("IDAT", new Uint8Array(8)),
      pngChunk("IEND", new Uint8Array(0)),
    );
    const { deck, codes } = await importOk(picturePptx(huge));
    expect(deck.slides[0]?.elements[0]?.type).toBe("shape");
    expect(codes).toEqual([`import/image-placeholder ${E0}`]);
  });

  it("11 malicious: a picture extension with another signature: the type comes from the signature", async () => {
    const { deck } = await importOk(picturePptx(tinyJpeg(), "photo.png"));
    expect(Object.values(deck.assets).map((a) => a.type)).toEqual(["image/jpeg"]);
    const garbage = await importOk(picturePptx(new TextEncoder().encode("GIF00 nope"), "x.png"));
    expect(garbage.codes).toEqual([`import/image-placeholder ${E0}`]);
  });

  it("11 malicious: javascript: and file: hyperlinks are dropped with import/link-dropped", async () => {
    for (const target of [
      "javascript:alert(1)",
      "file:///C:/Windows/system32/calc.exe",
      "JAVASCRIPT:x",
    ]) {
      const { elements, codes } = await importTree(
        sp({ txBody: txBody(para(run("x", "", '<a:hlinkClick r:id="rIdH"/>'))) }),
        {
          slide: { rels: [{ id: "rIdH", type: "hyperlink", target, external: true }] },
        },
      );
      expect(JSON.stringify(elements)).not.toContain("link");
      expect(codes).toEqual([`import/link-dropped ${E0}`]);
    }
  });

  it("11 malicious: hostile strings in text, alt and notes import intact", async () => {
    const hostile = '<script>alert(1)</script> ]]> " onload="x';
    const bytes = buildPptx({
      slides: [
        {
          tree: shapeText(hostile) + pic({ embed: "rIdP", descr: hostile }),
          rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
          notes: hostile,
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: PNG }],
    });
    const { deck } = await importOk(bytes);
    const [text, image] = deck.slides[0]?.elements ?? [];
    expect(shape(text).text?.paragraphs[0]?.runs[0]?.text).toBe(hostile);
    expect(image?.type === "image" && image.alt).toBe(hostile);
    expect(deck.slides[0]?.notes).toBe(hostile);
  });

  it("08 content: forbidden characters are removed and CR LF becomes LF, with import/value-clamped", async () => {
    const tree = sp({ txBody: txBody(para("<a:r><a:t>a\u0085b\u007fc&#13;&#10;d</a:t></a:r>")) });
    const { elements, codes } = await importTree(tree);
    expect(shape(elements[0]).text?.paragraphs[0]?.runs[0]?.text).toBe("abc\nd");
    expect(codes).toEqual([`import/value-clamped ${E0}`]);
  });
});

describe("05 coercion to schema limits", () => {
  it("05 coercion: font size out of range goes to the nearest bound (size 0 → 1)", async () => {
    const zero = await importTree(shapeText("x", 'sz="0"'));
    expect(shape(zero.elements[0]).text?.paragraphs[0]?.runs[0]?.size).toBe(1);
    expect(zero.codes).toEqual([`import/value-clamped ${E0}`]);
    expect(zero.diagnostics[0]?.data).toMatchObject({ field: "size", value: 0 });
    const huge = await importTree(shapeText("x", 'sz="400000"'));
    expect(shape(huge.elements[0]).text?.paragraphs[0]?.runs[0]?.size).toBe(400);
  });

  it("05 coercion: line spacing and line width out of range go to the nearest bound", async () => {
    const spacing = await importTree(
      sp({
        txBody: txBody(
          para(run("x"), '<a:pPr><a:lnSpc><a:spcPct val="900000"/></a:lnSpc></a:pPr>'),
        ),
      }),
    );
    expect(shape(spacing.elements[0]).text?.paragraphs[0]?.lineSpacing).toBe(3);
    expect(spacing.codes).toEqual([`import/value-clamped ${E0}`]);
    const width = await importTree(
      sp({ spPr: `<a:prstGeom prst="rect"/><a:ln w="20000000">${solid("000000")}</a:ln>` }),
    );
    expect(shape(width.elements[0]).stroke?.width).toBe(100);
    expect(width.codes).toEqual([`import/value-clamped ${E0}`]);
  });

  it("05 coercion: paragraph spacing above the schema maximum is clamped", async () => {
    const { elements, codes } = await importTree(
      sp({
        txBody: txBody(
          para(run("x"), '<a:pPr><a:spcBef><a:spcPts val="158400"/></a:spcBef></a:pPr>'),
        ),
      }),
    );
    expect(shape(elements[0]).text?.paragraphs[0]?.spaceBefore).toBe(1584);
    expect(codes).toEqual([]);
    const over = await importTree(
      sp({
        txBody: txBody(
          para(run("x"), '<a:pPr><a:spcBef><a:spcPts val="9000000"/></a:spcBef></a:pPr>'),
        ),
      }),
    );
    expect(over.codes).toEqual([`import/value-clamped ${E0}`]);
  });

  it("05 coercion: a coordinate or size out of range drops the element", async () => {
    const { elements, codes } = await importTree(
      sp({ box: { x: 200_000, y: 0, w: 10, h: 10 }, txBody: txBody(para(run("x"))) }),
    );
    expect(elements).toEqual([]);
    expect(codes).toEqual(["import/element-dropped /slides/0"]);
  });

  it("05 coercion: fill or stroke with zero opacity is removed", async () => {
    const { elements, codes } = await importTree(
      sp({
        spPr: `<a:prstGeom prst="rect"/>${solid("FF0000", '<a:alpha val="0"/>')}`,
        txBody: txBody(para(run("x"))),
      }),
    );
    expect(shape(elements[0]).fill).toBeUndefined();
    expect(codes).toEqual([`import/value-clamped ${E0}`]);
  });

  it("05 coercion: a picture with zero opacity is dropped", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({ embed: "rIdP", blip: '<a:alphaModFix amt="0"/>' }),
          rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: PNG }],
    });
    const { deck, codes } = await importOk(bytes);
    expect(deck.slides[0]?.elements).toEqual([]);
    expect(codes).toEqual(["import/element-dropped /slides/0"]);
  });

  it("05 coercion, 11 malicious: crop 0.6 + 0.6 leaves nothing visible and drops the element", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({
            embed: "rIdP",
            fill: '<a:srcRect l="60000" r="60000"/><a:stretch><a:fillRect/></a:stretch>',
          }),
          rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: PNG }],
    });
    const { deck, codes } = await importOk(bytes);
    expect(deck.slides[0]?.elements).toEqual([]);
    expect(codes).toEqual(["import/element-dropped /slides/0"]);
  });

  it("05 coercion: run text, notes and alt text longer than the limit are cut", async () => {
    const long = "y".repeat(100_005);
    const bytes = buildPptx({
      slides: [
        {
          tree:
            shapeText(long) +
            pic({ embed: "rIdP", descr: "z".repeat(2100), box: { x: 0, y: 0, w: 50, h: 50 } }),
          rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
          notes: long,
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: PNG }],
    });
    const { deck, codes } = await importOk(bytes);
    const [text, image] = deck.slides[0]?.elements ?? [];
    expect(shape(text).text?.paragraphs[0]?.runs[0]?.text).toHaveLength(100_000);
    expect(image?.type === "image" && image.alt).toHaveLength(2000);
    expect(deck.slides[0]?.notes).toHaveLength(100_000);
    expect(codes).toEqual([
      "import/value-clamped /slides/0/elements/0",
      "import/value-clamped /slides/0/elements/1",
      "import/value-clamped /slides/0/notes",
    ]);
  });

  it("05 acceptance: every successful import passes validate (coercion cases above)", async () => {
    const { deck } = await importTree(
      shapeText("x", 'sz="0"') + sp({ id: 3, box: { x: -500_000, y: 0, w: 1, h: 1 } }),
    );
    expect(validate(deck).ok).toBe(true);
  });
});
