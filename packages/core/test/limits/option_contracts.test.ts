// B1/B2: one convention for the options of every public function (schema/options.ts,
// 10-diagnostics.md "Правила"). B3: host callbacks. B4: outline precondition.
import { describe, expect, it } from "vitest";
import { admitAsset, createMemoryAssetStore } from "../../src/assets/index.ts";
import { packBundle, unpackBundle } from "../../src/bundle/index.ts";
import { createDeck } from "../../src/create_deck.ts";
import type { Diagnostic, Result } from "../../src/diagnostics/index.ts";
import { exportPptx } from "../../src/export/index.ts";
import { importPptx } from "../../src/import/index.ts";
import { normalize } from "../../src/normalize.ts";
import { outline } from "../../src/outline.ts";
import { renderSlide } from "../../src/render/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { apply, defaultTemplate, type TextMeasurer } from "../../src/semantic/index.ts";
import { buildPptx } from "../support/pptx_builder.ts";
import { makePng } from "../support/png.ts";

type Summary = [code: string, path: string | undefined, source: unknown];

function summary(result: Result<unknown>): Summary[] {
  expect(result.ok).toBe(false);
  return result.diagnostics.map((d: Diagnostic) => [d.code, d.path, d.data?.["source"]]);
}

const ASSET = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";
const assets = { [ASSET]: { type: "image/png" as const, bytes: 100, width: 1200, height: 800 } };

/** A deck with one image-text slide whose picture is in the manifest. */
function imageDeck(): Deck {
  const result = apply(
    createDeck(),
    [
      {
        op: "addSlide",
        layout: "image-text",
        slots: { title: "Team", image: { asset: ASSET, alt: "Team" }, body: "Text" },
      },
    ],
    { template: defaultTemplate, assets },
  );
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value.deck;
}

const png = makePng(2, 2, () => [1, 2, 3]);
const bad = (value: unknown) => value as never;

describe("B1/B2: options of the Result functions", () => {
  it("B1: importPptx: unknown key, wrong type; B2: null rejects with TypeError", async () => {
    const bytes = buildPptx({ slides: [{}] });
    expect(summary(await importPptx(bytes, bad({ limit: {} })))).toEqual([
      ["schema/unknown-field", "/limit", "options"],
    ]);
    expect(summary(await importPptx(bytes, bad({ store: {}, signal: "x" })))).toEqual([
      ["schema/invalid-type", "/store", "options"],
      ["schema/invalid-type", "/signal", "options"],
    ]);
    await expect(importPptx(bytes, bad(null))).rejects.toThrow(TypeError);
    await expect(importPptx(bytes, bad(5))).rejects.toThrow(/options must be an object/);
    expect((await importPptx(bytes, bad({ store: undefined, signal: undefined }))).ok).toBe(true);
  });

  it("B1: unpackBundle: unknown key, wrong type; B2: null rejects with TypeError", async () => {
    const packed = await packBundle(createDeck(), createMemoryAssetStore());
    if (!packed.ok) throw new Error("pack failed");
    expect(summary(await unpackBundle(packed.value, bad({ assetLimits: {} })))).toEqual([
      ["schema/unknown-field", "/assetLimits", "options"],
    ]);
    expect(summary(await unpackBundle(packed.value, bad({ signal: {} })))).toEqual([
      ["schema/invalid-type", "/signal", "options"],
    ]);
    await expect(unpackBundle(packed.value, bad(null))).rejects.toThrow(TypeError);
  });

  it("B1: packBundle: unknown key, wrong type; B2: null rejects with TypeError", async () => {
    const store = createMemoryAssetStore();
    expect(summary(await packBundle(createDeck(), store, bad({ limits: {} })))).toEqual([
      ["schema/unknown-field", "/limits", "options"],
    ]);
    expect(summary(await packBundle(createDeck(), store, bad({ assetLimits: 5 })))).toEqual([
      ["schema/invalid-type", "/assetLimits", "options"],
    ]);
    await expect(packBundle(createDeck(), store, bad(null))).rejects.toThrow(TypeError);
  });

  it("B1: exportPptx: unknown key, wrong type; B2: null and non-objects reject with TypeError", async () => {
    const store = createMemoryAssetStore();
    expect(summary(await exportPptx(createDeck(), store, bad({ author: "x" })))).toEqual([
      ["schema/unknown-field", "/author", "options"],
    ]);
    expect(summary(await exportPptx(createDeck(), store, bad({ title: 5 })))).toEqual([
      ["schema/invalid-type", "/title", "options"],
    ]);
    await expect(exportPptx(createDeck(), store, bad(null))).rejects.toThrow(TypeError);
    await expect(exportPptx(createDeck(), store, bad([]))).rejects.toThrow(/not an array/);
  });

  it("B1: admitAsset: unknown key, wrong type; B2: null rejects with TypeError", async () => {
    expect(summary(await admitAsset(png, bad({ maxBytes: 1 })))).toEqual([
      ["schema/unknown-field", "/maxBytes", "options"],
    ]);
    expect(summary(await admitAsset(png, bad({ processor: () => png })))).toEqual([
      ["schema/invalid-type", "/processor", "options"],
    ]);
    await expect(admitAsset(png, bad(null))).rejects.toThrow(TypeError);
  });

  it("B1: createMemoryAssetStore: put reports unknown keys and wrong types; B2: null throws at once", async () => {
    expect(summary(await createMemoryAssetStore(bad({ limitz: {} })).put(png))).toEqual([
      ["schema/unknown-field", "/limitz", "options"],
    ]);
    expect(summary(await createMemoryAssetStore(bad({ processor: 1 })).put(png))).toEqual([
      ["schema/invalid-type", "/processor", "options"],
    ]);
    expect(() => createMemoryAssetStore(bad(null))).toThrow(TypeError);
  });

  it("B1: apply: unknown context key, wrong measurer and assets; B2: null throws TypeError", () => {
    expect(summary(apply(createDeck(), [], bad({ templates: defaultTemplate })))).toEqual([
      ["schema/unknown-field", "/templates", "options"],
    ]);
    expect(summary(apply(createDeck(), [], bad({ measurer: { width: () => 1 } })))).toEqual([
      ["schema/invalid-type", "/measurer", "options"],
    ]);
    const meta = summary(apply(createDeck(), [], bad({ assets: { [ASSET]: { type: "x" } } })));
    expect(meta[0]?.[1]).toMatch(/^\/assets\//);
    expect(meta[0]?.[2]).toBe("options");
    expect(() => apply(createDeck(), [], bad(null))).toThrow(TypeError);
    expect(() => apply(createDeck(), [], bad("context"))).toThrow(/context must be an object/);
  });
});

describe("B1/B2: options of renderSlide (no Result: TypeError)", () => {
  it("B1: renderSlide: an unknown key or a wrong type throws TypeError naming the option", () => {
    const deck = imageDeck();
    const id = deck.slides[0]!.id;
    expect(() => renderSlide(deck, id, bad({ assetURL: () => "blob:x" }))).toThrow(
      /renderSlide: invalid options: options\/assetURL/,
    );
    expect(() => renderSlide(deck, id, bad({ assetUrl: "blob:x" }))).toThrow(TypeError);
    expect(renderSlide(deck, id, { assetUrl: undefined } as never)).toBe(renderSlide(deck, id));
  });

  it("B2: renderSlide: null options throw TypeError", () => {
    const deck = imageDeck();
    expect(() => renderSlide(deck, deck.slides[0]!.id, bad(null))).toThrow(TypeError);
  });
});

describe("B3: host callbacks", () => {
  const measure = (measurer: TextMeasurer) =>
    apply(
      createDeck(),
      [{ op: "addSlide", layout: "title-content", slots: { title: "A", body: "b c" } }],
      { template: defaultTemplate, measurer },
    );

  it("B3: a measurer width that is NaN, infinite or negative is a host bug: TypeError", () => {
    for (const width of [Number.NaN, Number.POSITIVE_INFINITY, -1, "5"]) {
      const measurer = { width: () => width as number, knows: () => true };
      expect(() => measure(measurer)).toThrow(/TextMeasurer.width returned/);
    }
  });

  it("B3: a measurer knows() that is not a boolean is a host bug: TypeError", () => {
    expect(() => measure({ width: () => 1, knows: () => 1 as unknown as boolean })).toThrow(
      /TextMeasurer.knows returned number/,
    );
  });

  it("B3: an exception of the measurer propagates out of apply", () => {
    const boom = new Error("measurer failed");
    const measurer = {
      width: () => {
        throw boom;
      },
      knows: () => true,
    };
    expect(() => measure(measurer)).toThrow(boom);
  });

  it("B3: a valid host measurer, zero widths included, is accepted", () => {
    expect(measure({ width: () => 0, knows: () => true }).ok).toBe(true);
  });

  it("B3: an exception of assetUrl propagates; a non-URL result draws the placeholder", () => {
    const deck = imageDeck();
    const id = deck.slides[0]!.id;
    const boom = new Error("assetUrl failed");
    expect(() =>
      renderSlide(deck, id, {
        assetUrl: () => {
          throw boom;
        },
      }),
    ).toThrow(boom);
    const html = renderSlide(deck, id, { assetUrl: () => 42 as unknown as string });
    expect(html).toContain("data-lilideck-placeholder");
  });

  it("B3: a processor that throws or returns no bytes is a failed conversion", async () => {
    const bmp = new Uint8Array([0x42, 0x4d, 0, 0]);
    for (const processor of [
      {
        convert: async () => {
          throw new Error("x");
        },
      },
      { convert: async () => "png" as unknown as Uint8Array },
    ]) {
      const result = await admitAsset(bmp, { processor });
      expect(result.diagnostics.map((d) => d.code)).toEqual(["asset/unsupported-type"]);
    }
  });
});

describe("B4: outline requires a valid deck", () => {
  it("B4: a value without slides and assets throws TypeError naming the precondition", () => {
    for (const deck of [{}, null, { slides: [] }, { slides: {}, assets: {} }]) {
      expect(() => outline(deck as unknown as Deck)).toThrow(/run validate first/);
    }
  });

  it("B4: a valid deck gives its outline", () => {
    expect(outline(imageDeck()).slides).toHaveLength(1);
  });
});

describe("I105: positional arguments are checked before any work", () => {
  it("I105: exportPptx and packBundle with a store that is not an AssetStore reject with TypeError, even for an empty deck", async () => {
    for (const store of [null, {}, { get: () => undefined }]) {
      await expect(exportPptx(createDeck(), store as never)).rejects.toThrow(TypeError);
      await expect(packBundle(createDeck(), store as never)).rejects.toThrow(TypeError);
    }
  });

  it("I105: importPptx with bytes that are not a Uint8Array rejects with TypeError", async () => {
    for (const bytes of [null, "pptx", [80, 75], new ArrayBuffer(4)]) {
      await expect(importPptx(bytes as never)).rejects.toThrow(TypeError);
    }
  });

  it("I105: normalize of a value that is not a deck throws TypeError naming the precondition", () => {
    for (const value of [null, {}, { x: 1 }, { slides: {} }]) {
      expect(() => normalize(value as never)).toThrow(/run validate first/);
    }
    expect(normalize(createDeck())).toEqual(createDeck());
  });
});
