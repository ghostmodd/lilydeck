/**
 * 05-import.md: pipeline, package, invalid relationships, slide walk, ids, coercion of
 * the slide size. Every case is a hand-made pptx built by `test/support/pptx_builder.ts`.
 */
import { describe, expect, it } from "vitest";
import { writeZip } from "../../src/internal/zip/index.ts";
import { importPptx } from "../../src/import/index.ts";
import { validate } from "../../src/validate.ts";
import { normalize } from "../../src/normalize.ts";
import { FORMAT_VERSION } from "../../src/schema/version.ts";
import { craftZip } from "../support/malicious/zip.ts";
import { makePng } from "../support/png.ts";
import { readPackage } from "../support/pptx.ts";
import {
  MAIN_TYPES,
  buildPptx,
  graphicFrame,
  importError,
  importOk,
  para,
  pic,
  run,
  sp,
  txBody,
} from "../support/pptx_builder.ts";

const PNG = makePng(4, 2, () => [10, 20, 30]);
const text = (value: string, extra: Parameters<typeof sp>[0] = {}) =>
  sp({ txBody: txBody(para(run(value, 'sz="1200"'))), ...extra });

describe("05 pipeline and package", () => {
  it("05 API: result is a deck in normal form that passes validate, with the format version", async () => {
    const { deck } = await importOk(buildPptx({ slides: [{ tree: text("Hello") }] }));
    expect(deck.version).toBe(FORMAT_VERSION);
    expect(validate(deck).ok).toBe(true);
    expect(normalize(deck)).toEqual(deck);
    expect(deck.size).toEqual({ w: 960, h: 540 });
  });

  it("05 API: an empty presentation imports as a deck without slides", async () => {
    const { deck } = await importOk(buildPptx({ slides: [] }));
    expect(deck.slides).toEqual([]);
  });

  it("05 API: .ppsx and .pptm main parts are accepted, .potx is not-pptx", async () => {
    for (const mainType of [MAIN_TYPES.ppsx, MAIN_TYPES.pptm]) {
      const { deck } = await importOk(buildPptx({ mainType, slides: [{ tree: text("x") }] }));
      expect(deck.slides).toHaveLength(1);
    }
    expect(await importError(buildPptx({ mainType: MAIN_TYPES.potx, slides: [] }))).toEqual([
      "import/not-pptx",
    ]);
  });

  it("05 pipeline 1: OLE container is import/encrypted, other bytes import/not-zip", async () => {
    const ole = new Uint8Array(1024);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(await importError(ole)).toEqual(["import/encrypted"]);
    expect(await importError(new TextEncoder().encode("not a zip at all"))).toEqual([
      "import/not-zip",
    ]);
  });

  it("05 pipeline 3: package without a main part is import/not-pptx", async () => {
    const bytes = writeZip([{ name: "a.txt", data: new Uint8Array([1]), compress: false }]);
    expect(await importError(bytes)).toEqual(["import/not-pptx"]);
  });

  it("08 XML: Strict OOXML is import/strict-ooxml-unsupported", async () => {
    const packageRels =
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>';
    expect(await importError(buildPptx({ slides: [], packageRels }))).toEqual([
      "import/strict-ooxml-unsupported",
    ]);
  });

  it("05 API: an aborted signal gives import/aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await importPptx(buildPptx({ slides: [{ tree: text("x") }] }), {
      signal: controller.signal,
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((d) => d.code)).toEqual(["import/aborted"]);
  });

  it("05 pipeline: an unused part of the archive is never read (no error from a broken stray part)", async () => {
    const bytes = buildPptx({
      slides: [{ tree: text("x") }],
      parts: [{ name: "ppt/stray.xml", data: "<<<not xml" }],
    });
    expect((await importOk(bytes)).deck.slides).toHaveLength(1);
  });

  it("08 part names: a pptx repacked with directory entries imports like the original (I106)", async () => {
    const original = buildPptx({ slides: [{ tree: text("Hello") }] });
    const parts = await readPackage(original);
    const directories = new Set([...parts.keys()].flatMap(parentDirectories));
    const repacked = craftZip([
      ...[...directories].sort().map((name) => ({ name })),
      ...[...parts].map(([name, content]) => ({ name, content, method: 8 })),
    ]);
    const imported = await importOk(repacked);
    expect(imported.deck).toEqual((await importOk(original)).deck);
    expect(imported.codes).toEqual([]);
  });
});

/** `ppt/slides/slide1.xml` → `["ppt/", "ppt/slides/"]`. */
function parentDirectories(name: string): string[] {
  const segments = name.split("/").slice(0, -1);
  return segments.map((_, i) => `${segments.slice(0, i + 1).join("/")}/`);
}

describe("05 importer defects", () => {
  it("05 pipeline 7: an exception inside the importer becomes import/internal-error, never a throw", async () => {
    const store = {
      put: () => Promise.reject(new Error("store defect")),
      get: () => Promise.resolve(undefined),
      has: () => Promise.resolve(false),
    };
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({ embed: "rIdP" }),
          rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: PNG }],
    });
    expect(await importError(bytes, { store })).toEqual(["import/internal-error"]);
  });
});

describe("05 package: dropped content", () => {
  it("05 acceptance: macros, an OLE object and an external picture import with three diagnostics", async () => {
    const bytes = buildPptx({
      presentationRels: [{ id: "rIdVba", type: "vbaProject", target: "vbaProject.bin" }],
      mainType: MAIN_TYPES.pptm,
      parts: [
        { name: "ppt/vbaProject.bin", data: new Uint8Array([1, 2, 3]) },
        { name: "ppt/embeddings/oleObject1.bin", data: new Uint8Array([1]) },
      ],
      slides: [
        {
          tree:
            graphicFrame(
              "http://schemas.openxmlformats.org/presentationml/2006/ole",
              '<p:oleObj r:id="rIdOle"/>',
            ) + pic({ link: "rIdExt" }),
          rels: [
            { id: "rIdOle", type: "oleObject", target: "../embeddings/oleObject1.bin" },
            { id: "rIdExt", type: "image", target: "https://example.com/a.png", external: true },
          ],
        },
      ],
    });
    const { codes, deck } = await importOk(bytes);
    expect(codes).toContain("import/macros-dropped");
    expect(codes).toContain("import/embedded-object-dropped");
    expect(codes).toContain("import/external-link-dropped /slides/0");
    expect(codes).toContain("import/element-dropped /slides/0");
    expect(deck.slides[0]?.elements).toEqual([]);
  });

  it("05 package: embedded fonts give import/font-embedded-dropped", async () => {
    const bytes = buildPptx({
      slides: [],
      presentationExtra:
        '<p:embeddedFontLst><p:embeddedFont><p:font typeface="X"/><p:regular r:id="rIdF"/></p:embeddedFont></p:embeddedFontLst>',
      presentationRels: [{ id: "rIdF", type: "font", target: "fonts/font1.fntdata" }],
    });
    const { codes } = await importOk(bytes);
    expect(codes.filter((c) => c === "import/font-embedded-dropped")).toHaveLength(1);
  });

  it("05 package: an external link other than a hyperlink gives import/external-link-dropped", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: text("x"),
          rels: [
            {
              id: "rIdX",
              type: "http://example.com/other",
              target: "https://x.test/",
              external: true,
            },
          ],
        },
      ],
    });
    expect((await importOk(bytes)).codes).toContain("import/external-link-dropped");
  });

  it("05 package: comments, tags and thumbnails are ignored without diagnostics", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: text("x"),
          rels: [
            {
              id: "rIdC",
              type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments",
              target: "../comments/c1.xml",
            },
            {
              id: "rIdT",
              type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/tags",
              target: "../tags/t1.xml",
            },
          ],
        },
      ],
    });
    expect((await importOk(bytes)).codes).toEqual([]);
  });
});

describe("05 invalid relationships", () => {
  it("05 broken: picture → placeholder with import/broken-relationship", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({ embed: "rIdP" }),
          rels: [{ id: "rIdP", type: "image", target: "../media/missing.png" }],
        },
      ],
    });
    const { codes, deck } = await importOk(bytes);
    expect(codes).toEqual([
      "import/broken-relationship /slides/0/elements/0",
      "import/image-placeholder /slides/0/elements/0",
    ]);
    expect(deck.slides[0]?.elements[0]).toMatchObject({
      type: "shape",
      fill: { color: "#E4E7EB" },
    });
  });

  it("05 broken: notes → slide without notes", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: text("x"),
          rels: [{ id: "rIdN", type: "notesSlide", target: "../notesSlides/none.xml" }],
        },
      ],
    });
    const { codes, deck } = await importOk(bytes);
    expect(codes).toEqual(["import/broken-relationship"]);
    expect(deck.slides[0]?.notes).toBeUndefined();
  });

  it("05 broken: layout, master, theme → built-in defaults", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: sp({ txBody: txBody(para("<a:r><a:t>x</a:t></a:r>")) }),
          layoutTarget: "../slideLayouts/none.xml",
        },
      ],
    });
    const { codes, deck } = await importOk(bytes);
    expect(codes).toEqual(["import/broken-relationship"]);
    expect(deck.slides[0]?.elements[0]).toMatchObject({
      text: { paragraphs: [{ runs: [{ text: "x", font: "Arial", size: 18, color: "#000000" }] }] },
    });
    const noTheme = await importOk(
      buildPptx({ themeElements: null, slides: [{ tree: text("y") }] }),
    );
    expect(noTheme.codes).toEqual(["import/broken-relationship"]);
  });

  it("05 broken: hyperlink → link dropped, text stays", async () => {
    const tree = sp({ txBody: txBody(para(run("site", "", '<a:hlinkClick r:id="rIdGone"/>'))) });
    const { codes, deck } = await importOk(buildPptx({ slides: [{ tree }] }));
    expect(codes).toEqual(["import/broken-relationship /slides/0/elements/0"]);
    const element = deck.slides[0]?.elements[0];
    expect(element?.type === "shape" && element.text?.paragraphs[0]?.runs[0]).toMatchObject({
      text: "site",
    });
    expect(JSON.stringify(element)).not.toContain("link");
  });

  it("05 broken: slide → skipped", async () => {
    const bytes = buildPptx({
      slides: [{ tree: text("a") }, { tree: text("b"), omitPart: true }, { tree: text("c") }],
    });
    const { deck, codes } = await importOk(bytes);
    expect(deck.slides.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(JSON.stringify(deck)).toContain('"c"');
    expect(codes).toEqual(["import/broken-relationship"]);
  });

  it("05 broken: presentation → import/not-pptx", async () => {
    const packageRels =
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/missing.xml"/></Relationships>';
    expect(await importError(buildPptx({ slides: [], packageRels }))).toEqual(["import/not-pptx"]);
  });

  it("08 names: a picture relationship escaping the package with .. is broken, the picture a placeholder", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({ embed: "rIdP" }),
          rels: [{ id: "rIdP", type: "image", target: "../../../../evil.png" }],
        },
      ],
    });
    const { codes, deck } = await importOk(bytes);
    expect(codes).toContain("import/broken-relationship /slides/0/elements/0");
    expect(codes).toContain("import/image-placeholder /slides/0/elements/0");
    expect(deck.slides[0]?.elements[0]?.type).toBe("shape");
  });
});

describe("05 slide walk", () => {
  it("05 walk: slide size in points", async () => {
    const { deck } = await importOk(buildPptx({ size: [720, 405], slides: [] }));
    expect(deck.size).toEqual({ w: 720, h: 405 });
  });

  it("05 coercion: slide size out of range is clamped with import/value-clamped", async () => {
    const { deck, codes } = await importOk(buildPptx({ size: [10, 5000], slides: [] }));
    expect(deck.size).toEqual({ w: 72, h: 4032 });
    expect(codes).toEqual(["import/value-clamped /size/w", "import/value-clamped /size/h"]);
  });

  it("05 walk: hidden slide imports with import/hidden-slide", async () => {
    const { deck, codes } = await importOk(
      buildPptx({ slides: [{ tree: text("x"), attrs: 'show="0"' }] }),
    );
    expect(deck.slides).toHaveLength(1);
    expect(codes).toEqual(["import/hidden-slide /slides/0"]);
  });

  it("05 walk: animations and transitions give one import/animation-dropped per slide", async () => {
    const after = "<p:transition><p:fade/></p:transition><p:timing><p:tnLst/></p:timing>";
    const { codes } = await importOk(buildPptx({ slides: [{ tree: text("x"), after }] }));
    expect(codes).toEqual(["import/animation-dropped /slides/0"]);
  });

  it("05 walk: notes are the body placeholder text, paragraphs joined by \\n", async () => {
    const { deck } = await importOk(
      buildPptx({ slides: [{ tree: text("x"), notes: "First\n\nThird\twith tab" }] }),
    );
    expect(deck.slides[0]?.notes).toBe("First\n\nThird\twith tab");
  });

  it("05 walk: tables and charts (release 0.1), SmartArt and content parts are dropped with import/element-dropped", async () => {
    const tree =
      graphicFrame("http://schemas.openxmlformats.org/drawingml/2006/table", "<a:tbl/>") +
      graphicFrame(
        "http://schemas.openxmlformats.org/drawingml/2006/chart",
        '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdC"/>',
        5,
      ) +
      graphicFrame("http://schemas.openxmlformats.org/drawingml/2006/diagram", "", 6) +
      '<p:contentPart r:id="rIdInk"/>';
    const { diagnostics, deck } = await importOk(buildPptx({ slides: [{ tree }] }));
    expect(deck.slides[0]?.elements).toEqual([]);
    expect(diagnostics.map((d) => [d.code, d.data?.["kind"]])).toEqual([
      ["import/element-dropped", "table"],
      ["import/element-dropped", "chart"],
      ["import/element-dropped", "diagram"],
      ["import/element-dropped", "content-part"],
    ]);
  });

  it("05 walk: mc:AlternateContent takes mc:Fallback; without it the element is dropped", async () => {
    const mc = (inner: string) =>
      `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">${inner}</mc:AlternateContent>`;
    const tree =
      mc(
        `<mc:Choice Requires="p14">${text("choice")}</mc:Choice><mc:Fallback>${text("fallback", { id: 3 })}</mc:Fallback>`,
      ) + mc(`<mc:Choice Requires="p14">${text("only choice", { id: 4 })}</mc:Choice>`);
    const { deck, codes } = await importOk(buildPptx({ slides: [{ tree }] }));
    expect(JSON.stringify(deck.slides[0]?.elements)).toContain("fallback");
    expect(JSON.stringify(deck.slides[0]?.elements)).not.toContain("choice");
    expect(codes).toEqual(["import/element-dropped /slides/0"]);
  });
});

describe("05 ids", () => {
  it("05 ids: names lilideck:<id> restore ids; others get new ids after the largest restored one", async () => {
    const bytes = buildPptx({
      slides: [
        {
          name: "lilideck:s7",
          tree: text("a", { id: 2, name: "lilideck:e40" }) + text("b", { id: 3, name: "Title 1" }),
        },
        {
          name: "Slide two",
          tree:
            text("c", { id: 2, name: "lilideck:e40" }) + text("d", { id: 3, name: "lilideck:e5" }),
        },
        { name: "lilideck:s7", tree: "" },
      ],
    });
    const { deck } = await importOk(bytes);
    expect(deck.slides.map((s) => s.id)).toEqual(["s7", "s8", "s9"]);
    expect(deck.slides.flatMap((s) => s.elements.map((e) => e.id))).toEqual([
      "e40",
      "e41",
      "e42",
      "e5",
    ]);
  });

  it("05 ids: without saved ids, slides and elements are numbered in document order", async () => {
    const bytes = buildPptx({
      slides: [{ tree: text("a") + text("b", { id: 3 }) }, { tree: text("c") }],
    });
    const { deck } = await importOk(bytes);
    expect(deck.slides.map((s) => [s.id, s.elements.map((e) => e.id)])).toEqual([
      ["s1", ["e1", "e2"]],
      ["s2", ["e3"]],
    ]);
  });

  it("05 ids: slide jump links point at the restored slide id", async () => {
    const link = '<a:hlinkClick r:id="rIdJ" action="ppaction://hlinksldjump"/>';
    const bytes = buildPptx({
      slides: [
        {
          name: "lilideck:s3",
          tree: sp({ txBody: txBody(para(run("go", "", link))) }),
          rels: [{ id: "rIdJ", type: "slide", target: "slide2.xml" }],
        },
        { name: "lilideck:s9", tree: "" },
      ],
    });
    const { deck } = await importOk(bytes);
    const element = deck.slides[0]?.elements[0];
    expect(element?.type === "shape" && element.text?.paragraphs[0]?.runs[0]?.link).toEqual({
      slide: "s9",
    });
  });
});

describe("05 assets", () => {
  it("05 assets: the same media part on several slides is one asset", async () => {
    const slide = {
      tree: pic({ embed: "rIdP" }),
      rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
    };
    const bytes = buildPptx({
      slides: [slide, slide],
      parts: [{ name: "ppt/media/image1.png", data: PNG }],
    });
    const { deck, store } = await importOk(bytes);
    const ids = Object.keys(deck.assets);
    expect(ids).toHaveLength(1);
    expect(await store.has(ids[0] as string)).toBe(true);
    expect(deck.slides.map((s) => s.elements[0]?.type)).toEqual(["image", "image"]);
  });
});
