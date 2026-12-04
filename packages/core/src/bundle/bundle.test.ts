// Acceptance criteria of 02-assets.md, "Контейнер .lilideck", and the bundle rows of
// 11-testing "Вредоносные файлы". Runs in Node and in the browser.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbDeck } from "../../test/support/arbitraries.ts";
import { storeWith } from "../../test/support/export.ts";
import {
  ascii,
  referenceGif,
  referenceJpeg,
  referencePng,
  tinyJpeg,
  tinyPng,
} from "../../test/support/images.ts";
import { craftZip } from "../../test/support/malicious/zip.ts";
import { createMemoryAssetStore, type AssetRef, type AssetStore } from "../assets/index.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import { openZip, writeZip, type ZipWriteEntry } from "../internal/zip/index.ts";
import { normalize } from "../normalize.ts";
import type { Deck } from "../schema/deck.ts";
import { FORMAT_VERSION } from "../schema/version.ts";
import { packBundle, unpackBundle } from "./index.ts";

const utf8 = new TextEncoder();

/** A deck using a JPEG and a PNG; the GIF is in the store but not in the deck. */
async function fixture() {
  const { store, refs } = await storeWith([referenceJpeg(), referencePng(), referenceGif()]);
  const [jpeg, png] = refs as [AssetRef, AssetRef];
  const deck: Deck = {
    version: FORMAT_VERSION,
    size: { w: 960, h: 540 },
    assets: { [png.id]: png.meta, [jpeg.id]: jpeg.meta },
    slides: [
      {
        id: "s1",
        background: { image: png.id },
        elements: [
          { id: "e1", type: "image", x: 10, y: 10, w: 160, h: 80, asset: jpeg.id, alt: "Photo" },
        ],
      },
    ],
  } as Deck;
  return { store, deck, jpeg, png };
}

async function packed(deck: Deck, store: AssetStore): Promise<Uint8Array> {
  const result = await packBundle(deck, store);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
}

async function entriesOf(bundle: Uint8Array): Promise<ZipWriteEntry[]> {
  const opened = openZip(bundle);
  if (!opened.ok) throw new Error("not a zip");
  const out: ZipWriteEntry[] = [];
  for (const entry of opened.value.entries) {
    const read = await opened.value.read(entry);
    if (!read.ok) throw new Error("unreadable");
    out.push({ name: entry.name, data: read.value, compress: entry.method === "deflate" });
  }
  return out;
}

async function rejected(bytes: Uint8Array, options = {}): Promise<Diagnostic[]> {
  const result = await unpackBundle(bytes, options);
  expect(result.ok).toBe(false);
  return result.diagnostics.filter((d) => d.severity === "error");
}

const codes = (diagnostics: readonly Diagnostic[]) => diagnostics.map((d) => d.code);

/** Rebuilds a bundle with `deck.json` replaced. */
async function withDeckJson(
  bundle: Uint8Array,
  json: Uint8Array,
  compress = true,
): Promise<Uint8Array> {
  const entries = await entriesOf(bundle);
  return writeZip(
    entries.map((e) => (e.name === "deck.json" ? { ...e, data: json, compress } : e)),
  );
}

describe("02 criterion: unpackBundle(packBundle(d, s)) gives normalize(d) and a store with the same bytes", () => {
  it("reference deck", async () => {
    const { store, deck } = await fixture();
    const result = await unpackBundle(await packed(deck, store));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.value.deck).toEqual(normalize(deck));
    for (const id of Object.keys(deck.assets)) {
      expect(await result.value.store.get(id)).toEqual(await store.get(id));
    }
    expect(result.diagnostics).toEqual([]);
  });

  it("random decks with real assets", async () => {
    const { store, refs } = await storeWith([tinyJpeg(), tinyPng(), referenceGif()]);
    await fc.assert(
      fc.asyncProperty(arbDeck({ maxSlides: 3, maxElements: 3 }), async (random) => {
        const ids = Object.keys(random.assets);
        let json = JSON.stringify(random);
        ids.forEach((id, i) => (json = json.replaceAll(id, refs[i]!.id)));
        const deck = JSON.parse(json) as Deck;
        deck.assets = Object.fromEntries(ids.map((_, i) => [refs[i]!.id, refs[i]!.meta]));
        const target = createMemoryAssetStore();
        const result = await unpackBundle(await packed(deck, store), { store: target });
        if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
        expect(result.value.deck).toEqual(normalize(deck));
        expect(result.value.store).toBe(target);
        for (const id of Object.keys(result.value.deck.assets)) {
          expect(await target.get(id)).toEqual(await store.get(id));
        }
      }),
      { numRuns: 30 },
    );
  });
});

describe("02: packBundle writing rules", () => {
  it("entries: deck.json (deflate, normal form) then assets by id (stored); orphans left out", async () => {
    const { store, deck, jpeg, png } = await fixture();
    const gif = (await store.put(referenceGif())) as { ok: true; value: AssetRef };
    const withOrphan = { ...deck, assets: { ...deck.assets, [gif.value.id]: gif.value.meta } };
    const result = await packBundle(withOrphan, store);
    expect(result.ok).toBe(true);
    expect(codes(result.diagnostics)).toEqual(["schema/orphan-asset"]);
    const entries = await entriesOf(result.ok ? result.value : new Uint8Array(0));
    const assets = [`assets/${jpeg.id}.jpg`, `assets/${png.id}.png`].sort();
    expect(entries.map((e) => [e.name, e.compress])).toEqual([
      ["deck.json", true],
      ...assets.map((name) => [name, false]),
    ]);
    expect(JSON.parse(new TextDecoder().decode(entries[0]!.data))).toEqual(normalize(deck));
    expect(entries[0]!.data[0]).toBe("{".charCodeAt(0));
  });

  it("same input gives the same bytes", async () => {
    const { store, deck } = await fixture();
    expect(await packed(deck, store)).toEqual(await packed(deck, store));
  });

  it("an invalid deck gives no archive", async () => {
    const { store, deck } = await fixture();
    const result = await packBundle({ ...deck, slides: [{ id: "bad" }] } as unknown as Deck, store);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.every((d) => d.code.startsWith("schema/"))).toBe(true);
  });

  it("an asset missing from the store is asset/missing", async () => {
    const { deck, jpeg } = await fixture();
    const result = await packBundle(deck, (await storeWith([referencePng()])).store);
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: "asset/missing", path: `/assets/${jpeg.id}` }),
    ]);
  });

  it("bytes in the store that disagree with the manifest are asset/mismatch", async () => {
    const { store, deck, jpeg } = await fixture();
    const wrong = { ...deck, assets: { ...deck.assets, [jpeg.id]: { ...jpeg.meta, width: 17 } } };
    const result = await packBundle(wrong, store);
    expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([
      expect.objectContaining({
        code: "asset/mismatch",
        data: expect.objectContaining({ field: "width" }),
      }),
    ]);
  });
});

describe("02 criterion: a container with an extra entry, a substituted asset or an entry ../x is rejected", () => {
  it("extra entry: bundle/invalid-structure", async () => {
    const { store, deck } = await fixture();
    const entries = await entriesOf(await packed(deck, store));
    const bundle = writeZip([
      ...entries,
      { name: "readme.txt", data: ascii("hi"), compress: false },
    ]);
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({ code: "bundle/invalid-structure", data: { entry: "readme.txt" } }),
    ]);
  });

  it("substituted asset: asset/mismatch", async () => {
    const { store, deck, png } = await fixture();
    const other = (await storeWith([tinyPng()])).refs[0]!;
    const otherBytes = (await (await storeWith([tinyPng()])).store.get(other.id))!;
    const entries = await entriesOf(await packed(deck, store));
    const bundle = writeZip(
      entries.map((e) => (e.name === `assets/${png.id}.png` ? { ...e, data: otherBytes } : e)),
    );
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({
        code: "asset/mismatch",
        path: `/assets/${png.id}`,
        data: { field: "id", expected: png.id, actual: other.id },
      }),
    ]);
  });

  it("entry ../x: import/unsafe-part-name from the shared zip layer", async () => {
    const bundle = craftZip([
      { name: "deck.json", content: utf8.encode("{}") },
      { name: "../x", content: ascii("evil") },
    ]);
    expect(codes(await rejected(bundle))).toEqual(["import/unsafe-part-name"]);
  });
});

describe("02 criterion: correct id but wrong width in the manifest is asset/mismatch", () => {
  it("rejects", async () => {
    const { store, deck, jpeg } = await fixture();
    const bundle = await packed(deck, store);
    const wrong = { ...normalize(deck) };
    wrong.assets = { ...wrong.assets, [jpeg.id]: { ...jpeg.meta, width: jpeg.meta.width + 1 } };
    const tampered = await withDeckJson(bundle, utf8.encode(JSON.stringify(wrong)));
    expect(await rejected(tampered)).toEqual([
      expect.objectContaining({
        code: "asset/mismatch",
        path: `/assets/${jpeg.id}`,
        data: { field: "width", expected: jpeg.meta.width + 1, actual: jpeg.meta.width },
      }),
    ]);
  });
});

describe("02: unpackBundle reading rules", () => {
  it("missing deck.json: bundle/invalid-structure", async () => {
    const bundle = writeZip([{ name: "assets/readme.txt", data: ascii("x"), compress: false }]);
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({
        code: "bundle/invalid-structure",
        data: { entry: "assets/readme.txt" },
      }),
      expect.objectContaining({ code: "bundle/invalid-structure", data: { entry: "deck.json" } }),
    ]);
  });

  it("names are exact: DECK.JSON and an upper-case id are extra entries", async () => {
    const bundle = writeZip([
      { name: "DECK.JSON", data: ascii("{}"), compress: false },
      { name: `assets/${"A".repeat(32)}.png`, data: tinyPng(), compress: false },
      { name: `assets/${"a".repeat(32)}.jpeg`, data: tinyJpeg(), compress: false },
    ]);
    expect(codes(await rejected(bundle))).toEqual([
      "bundle/invalid-structure",
      "bundle/invalid-structure",
      "bundle/invalid-structure",
      "bundle/invalid-structure",
    ]);
  });

  it("an asset of the manifest missing from the container: bundle/invalid-structure", async () => {
    const { store, deck, jpeg } = await fixture();
    const entries = await entriesOf(await packed(deck, store));
    const bundle = writeZip(entries.filter((e) => !e.name.includes(jpeg.id)));
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({ code: "bundle/invalid-structure", path: `/assets/${jpeg.id}` }),
    ]);
  });

  it("an asset entry that is not in the manifest: bundle/invalid-structure", async () => {
    const { store, deck } = await fixture();
    const gif = (await storeWith([referenceGif()])).refs[0]!;
    const gifBytes = (await (await storeWith([referenceGif()])).store.get(gif.id))!;
    const entries = await entriesOf(await packed(deck, store));
    const name = `assets/${gif.id}.gif`;
    const bundle = writeZip([...entries, { name, data: gifBytes, compress: false }]);
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({ code: "bundle/invalid-structure", data: { entry: name } }),
    ]);
  });

  it("the same id twice with different extensions: bundle/invalid-structure", async () => {
    const { store, deck, png } = await fixture();
    const entries = await entriesOf(await packed(deck, store));
    const twin = entries.find((e) => e.name.includes(png.id))!;
    const bundle = writeZip([...entries, { ...twin, name: `assets/${png.id}.gif` }]);
    expect(codes(await rejected(bundle))).toEqual(["bundle/invalid-structure"]);
  });

  it("11: an asset whose extension disagrees with its signature (.png holding a JPEG): bundle/invalid-structure", async () => {
    const { store, deck, jpeg } = await fixture();
    const entries = await entriesOf(await packed(deck, store));
    const bundle = writeZip(
      entries.map((e) => (e.name.includes(jpeg.id) ? { ...e, name: `assets/${jpeg.id}.png` } : e)),
    );
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({ code: "bundle/invalid-structure", path: `/assets/${jpeg.id}` }),
    ]);
  });

  it("an asset that fails the gate keeps the gate code, with the manifest path", async () => {
    const { store, deck, jpeg } = await fixture();
    const entries = await entriesOf(await packed(deck, store));
    const bundle = writeZip(
      entries.map((e) => (e.name.includes(jpeg.id) ? { ...e, data: e.data.subarray(0, 40) } : e)),
    );
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({ code: "asset/corrupt", path: `/assets/${jpeg.id}` }),
    ]);
  });

  it("11: deck.json nested deeper than maxJsonDepth: limit/json-depth before JSON.parse", async () => {
    const { store, deck } = await fixture();
    const bomb = utf8.encode(`${"[".repeat(1_000_000)}${"]".repeat(1_000_000)}`);
    // Stored: a deflated bomb would already stop at limit/compression-ratio.
    const bundle = await withDeckJson(await packed(deck, store), bomb, false);
    expect(await rejected(bundle)).toEqual([
      expect.objectContaining({ code: "limit/json-depth", data: { maxJsonDepth: 64 } }),
    ]);
  });

  it("brackets inside strings do not count towards the depth", async () => {
    const { store, deck } = await fixture();
    const json = JSON.stringify({
      ...normalize(deck),
      slides: [{ ...deck.slides[0]!, notes: '[{"\\'.repeat(100) }],
    });
    const result = await unpackBundle(
      await withDeckJson(await packed(deck, store), utf8.encode(json)),
    );
    expect(result.ok).toBe(true);
    const shallow = await rejected(await packed(deck, store), { limits: { maxJsonDepth: 3 } });
    expect(codes(shallow)).toEqual(["limit/json-depth"]);
  });

  it("deck.json over maxJsonBytes: limit/json-size", async () => {
    const { store, deck } = await fixture();
    const diagnostics = await rejected(await packed(deck, store), {
      limits: { maxJsonBytes: 100 },
    });
    expect(codes(diagnostics)).toEqual(["limit/json-size"]);
  });

  it("deck.json that is not JSON, has a BOM or is not UTF-8: bundle/invalid-structure", async () => {
    const { store, deck } = await fixture();
    const bundle = await packed(deck, store);
    const json = utf8.encode(JSON.stringify(normalize(deck)));
    for (const bad of [
      ascii("{not json"),
      Uint8Array.of(0xef, 0xbb, 0xbf, ...json),
      Uint8Array.of(0x22, 0xff, 0x22),
    ]) {
      expect(await rejected(await withDeckJson(bundle, bad))).toEqual([
        expect.objectContaining({ code: "bundle/invalid-structure", data: { entry: "deck.json" } }),
      ]);
    }
  });

  it("deck.json that fails validate: the schema diagnostics", async () => {
    const { store, deck } = await fixture();
    const bad = utf8.encode(JSON.stringify({ ...normalize(deck), extra: 1 }));
    const diagnostics = await rejected(await withDeckJson(await packed(deck, store), bad));
    expect(codes(diagnostics)).toEqual(["schema/unknown-field"]);
  });

  it("08: __proto__ as a manifest key is rejected", async () => {
    const { store, deck } = await fixture();
    const json = JSON.stringify(normalize(deck)).replace(
      '"assets":{',
      '"assets":{"__proto__":{"type":"image/png","bytes":1,"width":1,"height":1},',
    );
    const diagnostics = await rejected(
      await withDeckJson(await packed(deck, store), utf8.encode(json)),
    );
    // validate should reject the key (08, "Правила JSON-входа"); the manifest check of the
    // container rejects it in any case, since no entry can carry that name.
    expect(diagnostics.length).toBeGreaterThan(0);
  });

  it("the archive goes through the zip limits of the pptx import", async () => {
    const { store, deck } = await fixture();
    const bundle = await packed(deck, store);
    expect(codes(await rejected(bundle, { limits: { maxFileBytes: 100 } }))).toEqual([
      "limit/file-size",
    ]);
    expect(codes(await rejected(bundle, { limits: { maxEntries: 1 } }))).toEqual(["limit/entries"]);
    expect(codes(await rejected(ascii("not a zip")))).toEqual(["import/not-zip"]);
  });

  it("a manifest entry without references is dropped from the result", async () => {
    const { store, deck } = await fixture();
    const gif = (await store.put(referenceGif())) as { ok: true; value: AssetRef };
    const withOrphan = { ...normalize(deck) };
    withOrphan.assets = { ...withOrphan.assets, [gif.value.id]: gif.value.meta };
    const entries = await entriesOf(await packed(deck, store));
    const bundle = writeZip([
      { name: "deck.json", data: utf8.encode(JSON.stringify(withOrphan)), compress: true },
      ...entries.slice(1),
      {
        name: `assets/${gif.value.id}.gif`,
        data: (await store.get(gif.value.id))!,
        compress: false,
      },
    ]);
    const result = await unpackBundle(bundle);
    expect(result.ok && result.value.deck).toEqual(normalize(deck));
    expect(codes(result.diagnostics)).toEqual(["schema/orphan-asset"]);
  });
});

describe("CR14: unpackBundle with a host store and a signal behaves like importPptx", () => {
  it("CR14: a throwing host store gives import/internal-error, not an exception", async () => {
    const { store, deck } = await fixture();
    const bundle = await packed(deck, store);
    const throwing: AssetStore = {
      put: () => Promise.reject(new Error("disk full")),
      get: () => Promise.resolve(undefined),
      has: () => Promise.resolve(false),
    };
    const errors = await rejected(bundle, { store: throwing });
    expect(codes(errors)).toEqual(["import/internal-error"]);
    expect(errors[0]!.data).toEqual({ error: "disk full" });
  });

  it("CR14: an aborted signal gives import/aborted before anything is read", async () => {
    const { store, deck } = await fixture();
    const target = createMemoryAssetStore();
    const controller = new AbortController();
    controller.abort();
    const errors = await rejected(await packed(deck, store), {
      store: target,
      signal: controller.signal,
    });
    expect(codes(errors)).toEqual(["import/aborted"]);
    for (const id of Object.keys(deck.assets)) expect(await target.has(id)).toBe(false);
  });

  it("CR14: aborting between assets stops; assets already put stay in the host store", async () => {
    const { store, deck } = await fixture();
    const controller = new AbortController();
    const memory = createMemoryAssetStore();
    const target: AssetStore = {
      put: async (bytes) => {
        const put = await memory.put(bytes);
        controller.abort();
        return put;
      },
      get: (id) => memory.get(id),
      has: (id) => memory.has(id),
    };
    const errors = await rejected(await packed(deck, store), {
      store: target,
      signal: controller.signal,
    });
    expect(codes(errors)).toEqual(["import/aborted"]);
    const kept = await Promise.all(Object.keys(deck.assets).map((id) => memory.has(id)));
    expect(kept.filter(Boolean)).toHaveLength(1);
  });
});
