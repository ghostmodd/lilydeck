import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbDeck } from "../../test/support/arbitraries.ts";
import {
  POOL_PICTURES,
  fixtureStore,
  storeWith,
  withRealAssets,
} from "../../test/support/export.ts";
import { partText, partXml, readPackage } from "../../test/support/pptx.ts";
import { createMemoryAssetStore } from "../assets/memory_store.ts";
import { createDeck } from "../create_deck.ts";
import assetsReference from "../features/image/fixtures/with_assets.deck.json" with { type: "json" };
import shapeReference from "../features/shape/fixtures/shape.deck.json" with { type: "json" };
import {
  attr,
  children,
  elements,
  is,
  parseXml,
  textContent,
  type XmlNode,
} from "../internal/xml/index.ts";
import { openZip } from "../internal/zip/index.ts";
import type { Deck } from "../schema/deck.ts";
import type { Run } from "../schema/text.ts";
import { exportPptx } from "./index.ts";
import { NS } from "./ooxml.ts";

const shapeDeck = () => structuredClone(shapeReference) as Deck;
const assetsDeck = () => structuredClone(assetsReference) as Deck;
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

async function exported(deck: Deck, store = createMemoryAssetStore(), options = {}) {
  const result = await exportPptx(deck, store, options);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice()));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Every descendant element with the given namespace and local name, in document order. */
function descendants(node: XmlNode, ns: string, local: string): XmlNode[] {
  return elements(node).flatMap((child) => [
    ...(is(child, ns, local) ? [child] : []),
    ...descendants(child, ns, local),
  ]);
}

function relationships(parts: ReadonlyMap<string, Uint8Array>, name: string) {
  return children(partXml(parts, name), REL_NS, "Relationship").map((r) => ({
    id: attr(r, "Id"),
    type: attr(r, "Type")?.split("/").at(-1),
    target: attr(r, "Target"),
    mode: attr(r, "TargetMode"),
  }));
}

/** Part names allowed by 06-export.md, "Каркас пакета". */
const SKELETON = [
  /^\[Content_Types\]\.xml$/,
  /^_rels\/\.rels$/,
  /^docProps\/(core|app)\.xml$/,
  /^ppt\/presentation\.xml$/,
  /^ppt\/_rels\/presentation\.xml\.rels$/,
  /^ppt\/theme\/theme[12]\.xml$/,
  /^ppt\/slideMasters\/(_rels\/)?slideMaster1\.xml(\.rels)?$/,
  /^ppt\/slideLayouts\/(_rels\/)?slideLayout1\.xml(\.rels)?$/,
  /^ppt\/slides\/(_rels\/)?slide[1-9]\d*\.xml(\.rels)?$/,
  /^ppt\/media\/[0-9a-f]{32}\.(png|jpeg|gif)$/,
  /^ppt\/charts\/(_rels\/)?chart[1-9]\d*\.xml(\.rels)?$/,
  /^ppt\/embeddings\/Microsoft_Excel_Worksheet[1-9]\d*\.xlsx$/,
  /^ppt\/notesMasters\/(_rels\/)?notesMaster1\.xml(\.rels)?$/,
  /^ppt\/notesSlides\/(_rels\/)?notesSlide[1-9]\d*\.xml(\.rels)?$/,
];

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

/** Structural checks every export must pass; returns the parts. */
async function checkPackage(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const parts = await readPackage(bytes);
  const names = [...parts.keys()];
  expect(names.slice(0, 2)).toEqual(["[Content_Types].xml", "_rels/.rels"]);
  expect(names.slice(2)).toEqual(names.slice(2).toSorted());
  for (const name of names) {
    expect(
      SKELETON.some((p) => p.test(name)),
      name,
    ).toBe(true);
    if (name.startsWith("ppt/media/")) continue;
    const xml = partText(parts, name);
    expect(xml.startsWith(DECLARATION), name).toBe(true);
    expect(xml).not.toContain("<!DOCTYPE");
    const parsed = parseXml(parts.get(name) ?? new Uint8Array(), { part: name });
    expect(parsed.diagnostics, name).toEqual([]);
  }
  return parts;
}

describe("exportPptx: reproducibility (06, Воспроизводимость)", () => {
  it("06: two exportPptx calls with equal arguments give byte-equal files", async () => {
    const store = await fixtureStore();
    const options = { title: "Reference", timestamp: "2026-12-03T10:00:00Z" };
    const first = await exported(assetsDeck(), store, options);
    const second = await exported(assetsDeck(), store, options);
    expect(second).toEqual(first);
  });

  // The same digests in the node and browser projects prove "same bytes in Node and the browser".
  it("06: the reference exports have pinned SHA-256 digests (Node and browser)", async () => {
    const options = { title: "Reference", timestamp: "2026-12-03T10:00:00Z" };
    expect(await sha256(await exported(shapeDeck(), createMemoryAssetStore(), options))).toBe(
      "7457d705da20a16e9266a29bfad562f24cb67c59b115041f5c4038996f03badd",
    );
    expect(await sha256(await exported(assetsDeck(), await fixtureStore(), options))).toBe(
      "0adfa62e267a60656fb1699f1e2183cf4fc5b7b650c7c2396a9b0a9e34095a5c",
    );
  });

  it("06: export does not read the clock: the default timestamp is 2000-01-01T00:00:00Z", async () => {
    const parts = await readPackage(await exported(createDeck()));
    const core = partXml(parts, "docProps/core.xml");
    expect(textContent(descendants(core, "http://purl.org/dc/terms/", "created")[0]!)).toBe(
      "2000-01-01T00:00:00Z",
    );
    expect(textContent(descendants(core, "http://purl.org/dc/terms/", "modified")[0]!)).toBe(
      "2000-01-01T00:00:00Z",
    );
  });

  it("06: XML parts are deflated and media parts are stored", async () => {
    const bytes = await exported(assetsDeck(), await fixtureStore());
    const archive = openZip(bytes);
    if (!archive.ok) throw new Error("not a zip");
    for (const entry of archive.value.entries) {
      expect(entry.method, entry.name).toBe(
        entry.name.startsWith("ppt/media/") ? "store" : "deflate",
      );
    }
  });
});

describe("exportPptx: package skeleton (06, Каркас пакета)", () => {
  it("06: an empty deck gives a package without slides", async () => {
    const parts = await checkPackage(await exported(createDeck()));
    expect([...parts.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/app.xml",
      "docProps/core.xml",
      "ppt/_rels/presentation.xml.rels",
      "ppt/presentation.xml",
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      "ppt/slideLayouts/slideLayout1.xml",
      "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      "ppt/slideMasters/slideMaster1.xml",
      "ppt/theme/theme1.xml",
    ]);
    const presentation = partXml(parts, "ppt/presentation.xml");
    expect(elements(presentation).map((e) => e.name)).toEqual([
      "p:sldMasterIdLst",
      "p:sldSz",
      "p:notesSz",
    ]);
    expect(attr(descendants(presentation, NS.p, "sldSz")[0]!, "cx")).toBe(String(960 * 12700));
    expect(attr(descendants(presentation, NS.p, "sldSz")[0]!, "cy")).toBe(String(540 * 12700));
    // K is at least 1.
    const layout = partXml(parts, "ppt/slideLayouts/slideLayout1.xml");
    expect(
      descendants(layout, NS.p, "ph").map((ph) => [attr(ph, "type"), attr(ph, "idx")]),
    ).toEqual([
      ["title", undefined],
      ["body", "1"],
    ]);
    expect(attr(descendants(layout, NS.p, "cSld")[0]!, "name")).toBe("lilydeck");
  });

  it("06: content types list every part, with Defaults for rels, xml and media", async () => {
    const parts = await readPackage(await exported(assetsDeck(), await fixtureStore()));
    const types = partXml(parts, "[Content_Types].xml");
    const ns = "http://schemas.openxmlformats.org/package/2006/content-types";
    expect(children(types, ns, "Default").map((d) => attr(d, "Extension"))).toEqual([
      "png",
      "rels",
      "xml",
    ]);
    const overrides = children(types, ns, "Override").map((o) => attr(o, "PartName"));
    const xmlParts = [...parts.keys()].filter(
      (n) => n.endsWith(".xml") && n !== "[Content_Types].xml",
    );
    expect(overrides).toEqual(xmlParts.map((n) => `/${n}`));
  });

  it("06: theme colors and fonts are the static ones", async () => {
    const parts = await readPackage(await exported(createDeck()));
    const theme = partXml(parts, "ppt/theme/theme1.xml");
    const scheme = descendants(theme, NS.a, "clrScheme")[0]!;
    expect(elements(scheme).map((c) => [c.name.slice(2), attr(elements(c)[0]!, "val")])).toEqual([
      ["dk1", "000000"],
      ["lt1", "FFFFFF"],
      ["dk2", "1F2933"],
      ["lt2", "F5F7FA"],
      ["accent1", "2563EB"],
      ["accent2", "F59E0B"],
      ["accent3", "10B981"],
      ["accent4", "EF4444"],
      ["accent5", "8B5CF6"],
      ["accent6", "14B8A6"],
      ["hlink", "1D4ED8"],
      ["folHlink", "6D28D9"],
    ]);
    expect(descendants(theme, NS.a, "latin").map((l) => attr(l, "typeface"))).toEqual([
      "Arial",
      "Arial",
    ]);
  });

  it("06: document properties carry the title, author lilydeck and the timestamp", async () => {
    const parts = await readPackage(
      await exported(createDeck(), createMemoryAssetStore(), {
        title: 'Quarterly <review> & "plans"',
        timestamp: "2026-12-03T10:00:00+03:00",
      }),
    );
    const core = partXml(parts, "docProps/core.xml");
    const dc = "http://purl.org/dc/elements/1.1/";
    expect(textContent(descendants(core, dc, "title")[0]!)).toBe('Quarterly <review> & "plans"');
    expect(textContent(descendants(core, dc, "creator")[0]!)).toBe("lilydeck");
    expect(textContent(descendants(core, "http://purl.org/dc/terms/", "created")[0]!)).toBe(
      "2026-12-03T10:00:00+03:00",
    );
    expect(partText(parts, "docProps/app.xml")).toContain("<Application>lilydeck</Application>");
  });

  it("06: notes master and its theme are written only when some slide has notes", async () => {
    const withNotes = await readPackage(await exported(assetsDeck(), await fixtureStore()));
    expect([...withNotes.keys()].filter((n) => n.includes("notes"))).toEqual([
      "ppt/notesMasters/_rels/notesMaster1.xml.rels",
      "ppt/notesMasters/notesMaster1.xml",
      "ppt/notesSlides/_rels/notesSlide2.xml.rels",
      "ppt/notesSlides/notesSlide2.xml",
    ]);
    expect(withNotes.has("ppt/theme/theme2.xml")).toBe(true);
    const deck = assetsDeck();
    delete deck.slides[1]!.notes;
    const parts = await readPackage(await exported(deck, await fixtureStore()));
    expect([...parts.keys()].some((n) => n.includes("notes") || n.includes("theme2"))).toBe(false);
    expect(partText(parts, "ppt/presentation.xml")).not.toContain("notesMasterIdLst");
  });

  it("06: every XML part of random decks parses strictly and the archive holds only skeleton parts", async () => {
    const { store, refs } = await storeWith(POOL_PICTURES);
    await fc.assert(
      fc.asyncProperty(arbDeck(), async (random) => {
        const deck = withRealAssets(random, refs);
        await checkPackage(await exported(deck, store));
      }),
      { numRuns: 40 },
    );
  });

  it("06: reference decks pass the structural checks", async () => {
    await checkPackage(await exported(shapeDeck()));
    await checkPackage(await exported(assetsDeck(), await fixtureStore()));
  });
});

describe("exportPptx: pipeline errors (06, Конвейер)", () => {
  it("06: a deck with an invalid field gives ok: false and no file", async () => {
    const deck = shapeDeck();
    (deck.slides[0]!.elements[0] as { x: unknown }).x = "left";
    const result = await exportPptx(deck, createMemoryAssetStore());
    expect(result.ok).toBe(false);
    expect("value" in result).toBe(false);
    expect(result.diagnostics.map((d) => [d.code, d.path])).toEqual([
      ["schema/invalid-type", "/slides/0/elements/0/x"],
    ]);
  });

  it("06: input that is not a deck at all gives ok: false and does not throw", async () => {
    for (const input of [null, 42, "deck", [], {}]) {
      const result = await exportPptx(input as unknown as Deck, createMemoryAssetStore());
      expect(result.ok).toBe(false);
    }
  });

  it("06: an asset missing from the store gives asset/missing and no file", async () => {
    const result = await exportPptx(assetsDeck(), createMemoryAssetStore());
    expect(result.ok).toBe(false);
    expect("value" in result).toBe(false);
    expect(result.diagnostics.map((d) => [d.code, d.path])).toEqual([
      ["asset/missing", "/assets/95c6bdf991f20b6e7567b51f9cae6ba9"],
      ["asset/missing", "/assets/9ed3f45d5792ef43b512210cce832a64"],
    ]);
  });

  it("06: a manifest with a wrong picture width and the right id gives asset/mismatch and no file", async () => {
    const deck = assetsDeck();
    deck.assets["95c6bdf991f20b6e7567b51f9cae6ba9"]!.width = 161;
    const result = await exportPptx(deck, await fixtureStore());
    expect(result.ok).toBe(false);
    expect("value" in result).toBe(false);
    const mismatch = result.diagnostics.find((d) => d.code === "asset/mismatch");
    expect(mismatch?.path).toBe("/assets/95c6bdf991f20b6e7567b51f9cae6ba9");
    expect(mismatch?.data?.field).toBe("width");
  });

  it("06: store bytes that differ from the manifest id give asset/mismatch", async () => {
    const deck = assetsDeck();
    const liar = await fixtureStore();
    const store = {
      ...liar,
      get: async (id: string) =>
        id === "9ed3f45d5792ef43b512210cce832a64"
          ? liar.get("95c6bdf991f20b6e7567b51f9cae6ba9")
          : liar.get(id),
    };
    const result = await exportPptx(deck, store);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.find((d) => d.code === "asset/mismatch")?.data?.field).toBe("id");
  });

  it("06: invalid options give schema diagnostics marked as options and no file", async () => {
    const bad = await exportPptx(createDeck(), createMemoryAssetStore(), {
      timestamp: "yesterday",
    });
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics.map((d) => [d.code, d.path, d.data?.source])).toEqual([
      ["schema/invalid-value", "/timestamp", "options"],
    ]);
    const unknown = await exportPptx(createDeck(), createMemoryAssetStore(), {
      author: "x",
    } as never);
    expect(unknown.diagnostics.map((d) => d.code)).toEqual(["schema/unknown-field"]);
    const control = await exportPptx(createDeck(), createMemoryAssetStore(), { title: "a\u0001" });
    expect(control.diagnostics.map((d) => d.code)).toEqual(["schema/invalid-value"]);
  });

  it("06: validation warnings are passed through on success", async () => {
    const deck = shapeDeck();
    Object.assign(deck.slides[0]!.elements[2]!, { x: 2000 });
    const result = await exportPptx(deck, createMemoryAssetStore());
    expect(result.ok).toBe(true);
    expect(result.diagnostics.map((d) => d.code)).toEqual(["schema/element-off-slide"]);
  });

  it("06: export does not mutate its arguments", async () => {
    const deck = assetsDeck();
    await exported(deck, await fixtureStore());
    expect(deck).toEqual(assetsDeck());
  });
});

describe("exportPptx: slides (06, Слайд)", () => {
  it("06: slide relationships: layout, notes, then element resources in order; same target, same id", async () => {
    const parts = await readPackage(await exported(assetsDeck(), await fixtureStore()));
    const media = "../media/95c6bdf991f20b6e7567b51f9cae6ba9.png";
    expect(relationships(parts, "ppt/slides/_rels/slide1.xml.rels")).toEqual([
      {
        id: "rId1",
        type: "slideLayout",
        target: "../slideLayouts/slideLayout1.xml",
        mode: undefined,
      },
      { id: "rId2", type: "image", target: media, mode: undefined },
      { id: "rId3", type: "hyperlink", target: "https://example.com/quadrants", mode: "External" },
      { id: "rId4", type: "slide", target: "slide2.xml", mode: undefined },
    ]);
    expect(relationships(parts, "ppt/slides/_rels/slide2.xml.rels")).toEqual([
      {
        id: "rId1",
        type: "slideLayout",
        target: "../slideLayouts/slideLayout1.xml",
        mode: undefined,
      },
      { id: "rId2", type: "notesSlide", target: "../notesSlides/notesSlide2.xml", mode: undefined },
      {
        id: "rId3",
        type: "image",
        target: "../media/9ed3f45d5792ef43b512210cce832a64.png",
        mode: undefined,
      },
    ]);
    expect(relationships(parts, "ppt/notesSlides/_rels/notesSlide2.xml.rels")).toEqual([
      {
        id: "rId1",
        type: "notesMaster",
        target: "../notesMasters/notesMaster1.xml",
        mode: undefined,
      },
      { id: "rId2", type: "slide", target: "../slides/slide2.xml", mode: undefined },
    ]);
  });

  it("06: object ids are 1 for the tree root, then 2, 3, … in element order; names carry ids", async () => {
    const parts = await readPackage(await exported(assetsDeck(), await fixtureStore()));
    const slide = partXml(parts, "ppt/slides/slide1.xml");
    expect(attr(descendants(slide, NS.p, "cSld")[0]!, "name")).toBe("lilydeck:s1");
    expect(descendants(slide, NS.p, "cNvPr").map((c) => [attr(c, "id"), attr(c, "name")])).toEqual([
      ["1", ""],
      ["2", "lilydeck:e1"],
      ["3", "lilydeck:e2"],
      ["4", "lilydeck:e3"],
      ["5", "lilydeck:e4"],
      ["6", "lilydeck:e5"],
      ["7", "lilydeck:e6"],
    ]);
  });

  it("06: slide content order is background, shape tree, color map override", async () => {
    const parts = await readPackage(await exported(assetsDeck(), await fixtureStore()));
    const slide = partXml(parts, "ppt/slides/slide2.xml");
    expect(elements(slide).map((e) => e.name)).toEqual(["p:cSld", "p:clrMapOvr"]);
    const cSld = elements(slide)[0]!;
    expect(elements(cSld).map((e) => e.name)).toEqual(["p:bg", "p:spTree"]);
    expect(partText(parts, "ppt/slides/slide2.xml")).toContain(
      '<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="rId3"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>',
    );
    expect(partText(parts, "ppt/slides/slide1.xml")).toContain(
      '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>',
    );
  });

  it("06: notes become one paragraph per line in the body placeholder of the notes slide", async () => {
    const deck = shapeDeck();
    deck.slides[0]!.notes = "First\n\n\tIndented  ";
    const parts = await readPackage(await exported(deck));
    const notes = partXml(parts, "ppt/notesSlides/notesSlide1.xml");
    const body = descendants(notes, NS.p, "sp")[1]!;
    expect(descendants(body, NS.a, "p").map((p) => textContent(p))).toEqual([
      "First",
      "",
      "\tIndented  ",
    ]);
  });
});

describe("exportPptx: placeholders (06, Плейсхолдеры)", () => {
  const body = (id: string, y: number) => ({
    id,
    type: "shape" as const,
    geometry: "rect" as const,
    x: 48,
    y,
    w: 400,
    h: 40,
    role: "body" as const,
    text: { paragraphs: [{ runs: [{ text: id, font: "Arial", size: 12, color: "#000000" }] }] },
  });

  it("06: the layout has a title and K body placeholders, K = most body shapes on one slide", async () => {
    const deck = createDeck();
    deck.slides.push(
      { id: "s1", background: { color: "#FFFFFF" }, elements: [body("e1", 40), body("e2", 100)] },
      {
        id: "s2",
        background: { color: "#FFFFFF" },
        elements: [body("e3", 40), body("e4", 100), body("e5", 160)],
      },
    );
    const parts = await readPackage(await exported(deck));
    const layout = partXml(parts, "ppt/slideLayouts/slideLayout1.xml");
    expect(
      descendants(layout, NS.p, "ph").map((ph) => [attr(ph, "type"), attr(ph, "idx")]),
    ).toEqual([
      ["title", undefined],
      ["body", "1"],
      ["body", "2"],
      ["body", "3"],
    ]);
    const slide2 = partXml(parts, "ppt/slides/slide2.xml");
    expect(
      descendants(slide2, NS.p, "ph").map((ph) => [attr(ph, "type"), attr(ph, "idx")]),
    ).toEqual([
      ["body", "1"],
      ["body", "2"],
      ["body", "3"],
    ]);
  });

  it("06: a title shape gets p:ph type=title and keeps its own frame", async () => {
    const parts = await readPackage(await exported(shapeDeck()));
    const slide = partXml(parts, "ppt/slides/slide1.xml");
    const title = descendants(slide, NS.p, "sp")[0]!;
    expect(descendants(title, NS.p, "ph").map((ph) => ({ ...ph.attrs }))).toEqual([
      { type: "title" },
    ]);
    expect(descendants(title, NS.a, "off").map((o) => [attr(o, "x"), attr(o, "y")])).toEqual([
      [String(48 * 12700), String(40 * 12700)],
    ]);
  });
});

describe("exportPptx: XML writing rules (06, Правила записи XML)", () => {
  const HOSTILE = [
    "<script>alert(1)</script>",
    "Tom & Jerry",
    "\"double\" and 'single'",
    "]]> end of CDATA",
    "\ttab\tseparated\t",
    "  leading and trailing  ",
    "emoji 😀👍🏽 and 中文",
    '" onload="alert(1)',
  ];

  function hostileDeck(): Deck {
    const deck = createDeck();
    const runs: Run[] = HOSTILE.map((text, i) => ({
      text: `${text}\n${i}`,
      font: "Arial",
      size: 12,
      color: "#000000",
      bold: i % 2 === 0,
    }));
    deck.slides.push({
      id: "s1",
      background: { color: "#FFFFFF" },
      elements: [
        {
          id: "e1",
          type: "shape",
          geometry: "rect",
          x: 0,
          y: 0,
          w: 400,
          h: 400,
          text: { paragraphs: [{ runs }] },
        },
        {
          id: "e2",
          type: "shape",
          geometry: "rect",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          text: {
            paragraphs: [
              {
                runs: [
                  {
                    text: "link",
                    font: "Arial",
                    size: 12,
                    color: "#000000",
                    link: { url: 'https://example.com/?a=1&b="2"<x>' },
                  },
                ],
              },
            ],
          },
        },
      ],
      notes: HOSTILE.join("\n"),
    });
    return deck;
  }

  it("06: hostile strings (<, &, quotes, ]]>, tabs, newlines in notes, edge spaces, emoji) give well-formed XML with the same text", async () => {
    const parts = await checkPackage(
      await exported(hostileDeck(), createMemoryAssetStore(), {
        title: HOSTILE.filter((h) => !h.includes("\t")).join(" "),
      }),
    );
    const slide = partXml(parts, "ppt/slides/slide1.xml");
    const shape = descendants(slide, NS.p, "sp")[0]!;
    const pieces = descendants(shape, NS.a, "t").map((t) => textContent(t));
    expect(pieces).toEqual(HOSTILE.flatMap((text, i) => [text, String(i)]));
    // Each "\n" became an a:br carrying the run's properties.
    expect(descendants(shape, NS.a, "br").map((br) => attr(elements(br)[0]!, "b"))).toEqual(
      HOSTILE.map((_, i) => (i % 2 === 0 ? "1" : "0")),
    );
    const notes = partXml(parts, "ppt/notesSlides/notesSlide1.xml");
    const notesBody = descendants(notes, NS.p, "sp")[1]!;
    expect(descendants(notesBody, NS.a, "p").map((p) => textContent(p))).toEqual(HOSTILE);
    expect(relationships(parts, "ppt/slides/_rels/slide1.xml.rels")[2]).toEqual({
      id: "rId3",
      type: "hyperlink",
      target: 'https://example.com/?a=1&b="2"<x>',
      mode: "External",
    });
  });

  it("06: enumerations go through lookup tables, never copied from the deck", async () => {
    const xml = partText(await readPackage(await exported(shapeDeck())), "ppt/slides/slide1.xml");
    for (const value of ['algn="ctr"', 'algn="just"', 'anchor="ctr"', 'anchor="b"', 'wrap="none"'])
      expect(xml).toContain(value);
    for (const raw of ['"center"', '"justify"', '"middle"', '"bottom"', '"bullet"', '"number"'])
      expect(xml).not.toContain(raw);
  });
});
