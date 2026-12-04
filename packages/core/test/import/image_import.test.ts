/** features/image.md, "Импорт": one hand-made pptx per row of the table. */
import { describe, expect, it } from "vitest";
import { createMemoryAssetStore } from "../../src/assets/memory_store.ts";
import type { Element } from "../../src/features/index.ts";
import { makePng } from "../support/png.ts";
import {
  buildPptx,
  importOk,
  pic,
  solid,
  sp,
  txBody,
  para,
  run,
  type PicSpec,
  type PptxSpec,
} from "../support/pptx_builder.ts";
import type { ImportOptions } from "../../src/import/index.ts";

const PNG = makePng(8, 4, (x) => [x * 30, 0, 0]);
const E0 = "/slides/0/elements/0";

async function importPicture(
  spec: PicSpec,
  data: Uint8Array = PNG,
  options?: ImportOptions,
  extra: Partial<PptxSpec> = {},
) {
  const bytes = buildPptx({
    ...extra,
    slides: [
      {
        tree: pic({ embed: "rIdP", ...spec }),
        rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
      },
    ],
    parts: [{ name: "ppt/media/image1.png", data }],
  });
  const imported = await importOk(bytes, options);
  return { ...imported, element: imported.deck.slides[0]?.elements[0] as Element | undefined };
}

describe("image.md import", () => {
  it("image import: p:pic with an embedded supported picture gives image; the bytes pass the gate", async () => {
    const { element, deck, store, codes } = await importPicture({
      descr: "A chart",
      box: { x: 1, y: 2, w: 80, h: 40 },
    });
    const id = Object.keys(deck.assets)[0] as string;
    expect(element).toEqual({
      id: "e1",
      type: "image",
      x: 1,
      y: 2,
      w: 80,
      h: 40,
      asset: id,
      alt: "A chart",
    });
    expect(deck.assets[id]).toEqual({ type: "image/png", bytes: PNG.length, width: 8, height: 4 });
    expect(await store.get(id)).toEqual(PNG);
    expect(codes).toEqual([]);
  });

  it("image import: crop, opacity, rotation, flip and link are read", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({
            embed: "rIdP",
            box: { x: 0, y: 0, w: 60, h: 40, rot: 90, flipV: true },
            blip: '<a:alphaModFix amt="50000"/>',
            fill: '<a:srcRect l="25000"/><a:stretch><a:fillRect/></a:stretch>',
            cNvPrChildren: '<a:hlinkClick r:id="rIdH"/>',
          }),
          rels: [
            { id: "rIdP", type: "image", target: "../media/image1.png" },
            { id: "rIdH", type: "hyperlink", target: "https://example.com/", external: true },
          ],
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: PNG }],
    });
    const { deck } = await importOk(bytes);
    expect(deck.slides[0]?.elements[0]).toMatchObject({
      rotation: 90,
      flipV: true,
      opacity: 0.5,
      crop: { l: 0.25, t: 0, r: 0, b: 0 },
      link: { url: "https://example.com/" },
    });
  });

  it("image import: a picture linked from outside (r:link) is dropped with import/external-link-dropped", async () => {
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({ link: "rIdX" }),
          rels: [
            { id: "rIdX", type: "image", target: "https://example.com/x.png", external: true },
          ],
        },
      ],
    });
    const { deck, codes } = await importOk(bytes);
    expect(deck.slides[0]?.elements).toEqual([]);
    expect(codes).toEqual(["import/external-link-dropped /slides/0"]);
  });

  it("image import: unsupported format with a host converter gives image from the converted bytes", async () => {
    const store = createMemoryAssetStore({ processor: { convert: async () => PNG } });
    const { element, codes } = await importPicture(
      {},
      new TextEncoder().encode("BM-not-really-a-bitmap"),
      { store },
    );
    expect(element?.type).toBe("image");
    expect(codes).toEqual([`asset/converted ${E0}`]);
  });

  it("image import: unsupported format without a converter, over limits, or corrupt gives the placeholder", async () => {
    const cases: [Uint8Array, ImportOptions | undefined][] = [
      [new TextEncoder().encode("BM-not-really-a-bitmap"), undefined],
      [PNG, { store: createMemoryAssetStore({ limits: { maxBytes: 10 } }) }],
      [PNG.slice(0, PNG.length - 20), undefined],
    ];
    for (const [data, options] of cases) {
      const { element, codes, deck } = await importPicture({ descr: "Team photo" }, data, options);
      expect(codes).toEqual([`import/image-placeholder ${E0}`]);
      expect(deck.assets).toEqual({});
      expect(element).toEqual({
        id: "e1",
        type: "shape",
        geometry: "rect",
        x: 10,
        y: 20,
        w: 100,
        h: 50,
        fill: { color: "#E4E7EB" },
        stroke: { color: "#9AA5B1", width: 1 },
        text: {
          valign: "middle",
          paragraphs: [
            {
              align: "center",
              runs: [{ text: "Team photo", font: "Arial", size: 12, color: "#52606D" }],
            },
          ],
        },
      });
    }
  });

  it("image import: the placeholder says Image when there is no alt text", async () => {
    const { element } = await importPicture({}, new Uint8Array([1, 2, 3]));
    expect(element?.type === "shape" && element.text?.paragraphs[0]?.runs[0]?.text).toBe("Image");
  });

  it("image import: a picture with an SVG copy uses the raster copy, SVG ignored", async () => {
    const svg =
      '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rIdSvg"/></a:ext></a:extLst>';
    const { element, codes } = await importPicture({ blip: svg });
    expect(element?.type).toBe("image");
    expect(codes).toEqual([]);
  });

  it("image import: negative crop is set to 0 with import/image-degraded", async () => {
    const { element, codes } = await importPicture({
      box: { x: 0, y: 0, w: 64, h: 40 },
      fill: '<a:srcRect l="-10000" r="20000"/><a:stretch><a:fillRect/></a:stretch>',
    });
    expect(element).toMatchObject({ crop: { l: 0, t: 0, r: 0.2, b: 0 } });
    expect(codes).toEqual([`import/image-degraded ${E0}`]);
  });

  it("image import: tiling becomes stretching with import/image-degraded", async () => {
    const { element, codes } = await importPicture({
      fill: '<a:tile tx="0" ty="0" sx="100000" sy="100000"/>',
    });
    expect(element?.type).toBe("image");
    expect(codes).toEqual([`import/image-degraded ${E0}`]);
  });

  it("image import: mask ellipse gives mask ellipse; another mask a rectangle with import/image-degraded", async () => {
    expect(
      (await importPicture({ spPr: '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>' })).element,
    ).toMatchObject({ mask: "ellipse" });
    const other = await importPicture({
      spPr: '<a:prstGeom prst="triangle"><a:avLst/></a:prstGeom>',
    });
    expect(other.element).not.toHaveProperty("mask");
    expect(other.codes).toEqual([`import/image-degraded ${E0}`]);
  });

  it("image import: recolor, brightness and other picture effects are dropped with import/image-degraded", async () => {
    expect((await importPicture({ blip: "<a:grayscl/>" })).codes).toEqual([
      `import/image-degraded ${E0}`,
    ]);
    expect((await importPicture({ blip: '<a:lum bright="20000"/>' })).codes).toEqual([
      `import/image-degraded ${E0}`,
    ]);
  });

  it("image import: a picture frame and a shadow are dropped with import/image-degraded", async () => {
    const frame = `<a:prstGeom prst="rect"/><a:ln w="12700">${solid("000000")}</a:ln>`;
    expect((await importPicture({ spPr: frame })).codes).toEqual([`import/image-degraded ${E0}`]);
    const shadow =
      '<a:prstGeom prst="rect"/><a:effectLst><a:outerShdw><a:srgbClr val="000000"/></a:outerShdw></a:effectLst>';
    expect((await importPicture({ spPr: shadow })).codes).toEqual([`import/image-degraded ${E0}`]);
  });

  it("image import: video or audio with a poster frame gives image from the poster with import/media-dropped", async () => {
    const { element, codes } = await importPicture({ nvPr: '<a:videoFile r:link="rIdV"/>' });
    expect(element?.type).toBe("image");
    expect(codes).toEqual([`import/media-dropped ${E0}`]);
  });

  it("image import: a shape without text filled with a picture gives image; rect no mask, ellipse mask, other degraded", async () => {
    const filled = (prst: string) =>
      sp({
        spPr: `<a:prstGeom prst="${prst}"/><a:blipFill><a:blip r:embed="rIdP"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`,
      });
    const run1 = async (prst: string) => {
      const { deck, codes } = await importOk(
        buildPptx({
          slides: [
            {
              tree: filled(prst),
              rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
            },
          ],
          parts: [{ name: "ppt/media/image1.png", data: PNG }],
        }),
      );
      return { element: deck.slides[0]?.elements[0], codes };
    };
    const rect = await run1("rect");
    expect(rect.element?.type).toBe("image");
    expect(rect.element).not.toHaveProperty("mask");
    expect((await run1("ellipse")).element).toMatchObject({ type: "image", mask: "ellipse" });
    const other = await run1("hexagon");
    expect(other.element?.type).toBe("image");
    expect(other.codes).toEqual([`import/image-degraded ${E0}`]);
  });

  it("image import: a picture-filled shape with text stays a shape (shape.md row)", async () => {
    const tree = sp({
      spPr: '<a:prstGeom prst="rect"/><a:blipFill><a:blip r:embed="rIdP"/></a:blipFill>',
      txBody: txBody(para(run("caption"))),
    });
    const { deck } = await importOk(
      buildPptx({
        slides: [{ tree, rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }] }],
        parts: [{ name: "ppt/media/image1.png", data: PNG }],
      }),
    );
    expect(deck.slides[0]?.elements[0]?.type).toBe("shape");
  });
});
