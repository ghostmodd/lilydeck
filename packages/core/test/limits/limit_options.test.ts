// CR2: limit options are validated strictly at every entry (08-security "Лимиты", decisions I28).
// F4: one root home for the protective-layer defaults.
import { describe, expect, it } from "vitest";
import { admitAsset, createMemoryAssetStore } from "../../src/assets/index.ts";
import { packBundle, unpackBundle } from "../../src/bundle/index.ts";
import { DEFAULT_BUNDLE_LIMITS } from "../../src/bundle/limits.ts";
import { createDeck } from "../../src/create_deck.ts";
import type { Diagnostic, Result } from "../../src/diagnostics/index.ts";
import { DEFAULT_IMPORT_LIMITS, importPptx } from "../../src/import/index.ts";
import { parseXml } from "../../src/internal/xml/index.ts";
import { openZip, writeZip } from "../../src/internal/zip/index.ts";
import {
  DEFAULT_JSON_LIMITS,
  DEFAULT_ZIP_LIMITS,
  parseLimits,
  pickLimits,
} from "../../src/schema/limit_options.ts";
import { buildPptx } from "../support/pptx_builder.ts";
import { makePng } from "../support/png.ts";

type Summary = { code: string; path: string | undefined; source: unknown };

function summary(result: Result<unknown>): Summary[] {
  expect(result.ok).toBe(false);
  return result.diagnostics.map((d: Diagnostic) => ({
    code: d.code,
    path: d.path,
    source: d.data?.["source"],
  }));
}

const option = (code: string, path: string): Summary => ({ code, path, source: "options" });

describe("CR2: parseLimits", () => {
  it("CR2: absent options and fields set to undefined keep the defaults", () => {
    expect(parseLimits(DEFAULT_ZIP_LIMITS, undefined)).toEqual({
      ok: true,
      value: DEFAULT_ZIP_LIMITS,
      diagnostics: [],
    });
    const parsed = parseLimits(DEFAULT_ZIP_LIMITS, { maxEntries: undefined, maxFileBytes: 10 });
    expect(parsed.ok && parsed.value).toEqual({ ...DEFAULT_ZIP_LIMITS, maxFileBytes: 10 });
  });

  it("CR2: NaN, infinity, strings, zero, negatives and unknown names are schema/* errors", () => {
    const bad = {
      maxEntries: Number.NaN,
      maxFileBytes: Number.POSITIVE_INFINITY,
      maxCompressionRatio: "100",
      maxTotalUncompressedBytes: 0,
      maxEntryUncompressedBytes: -1,
      maxEntriez: 5,
    };
    const result = summary(parseLimits(DEFAULT_ZIP_LIMITS, bad));
    expect(result).toEqual(
      expect.arrayContaining([
        option("schema/invalid-type", "/limits/maxEntries"),
        option("schema/invalid-type", "/limits/maxFileBytes"),
        option("schema/invalid-type", "/limits/maxCompressionRatio"),
        option("schema/invalid-value", "/limits/maxTotalUncompressedBytes"),
        option("schema/invalid-value", "/limits/maxEntryUncompressedBytes"),
        option("schema/unknown-field", "/limits/maxEntriez"),
      ]),
    );
    expect(result).toHaveLength(6);
  });

  it("CR2: a limits option that is not an object is schema/invalid-type at /limits", () => {
    expect(summary(parseLimits(DEFAULT_ZIP_LIMITS, 5))).toEqual([
      option("schema/invalid-type", "/limits"),
    ]);
    expect(summary(parseLimits(DEFAULT_ZIP_LIMITS, null))).toEqual([
      option("schema/invalid-type", "/limits"),
    ]);
  });

  it("CR2: pickLimits takes the named subset", () => {
    expect(pickLimits(DEFAULT_ZIP_LIMITS, DEFAULT_IMPORT_LIMITS)).toEqual(DEFAULT_ZIP_LIMITS);
  });
});

describe("CR2: every entry rejects bad limit options", () => {
  it("CR2: importPptx", async () => {
    const bytes = buildPptx({ slides: [{}] });
    expect(summary(await importPptx(bytes, { limits: { maxSlides: Number.NaN } }))).toEqual([
      option("schema/invalid-type", "/limits/maxSlides"),
    ]);
    const unknown = { limits: { maxSlidez: 1 } } as unknown as Parameters<typeof importPptx>[1];
    expect(summary(await importPptx(bytes, unknown))).toEqual([
      option("schema/unknown-field", "/limits/maxSlidez"),
    ]);
  });

  it("CR2: unpackBundle; it also accepts the import-only names of ImportLimits (02-assets)", async () => {
    const store = createMemoryAssetStore();
    const packed = await packBundle(createDeck(), store);
    if (!packed.ok) throw new Error("pack failed");
    const bad = { limits: { maxJsonDepth: "5" } } as unknown as Parameters<typeof unpackBundle>[1];
    expect(summary(await unpackBundle(packed.value, bad))).toEqual([
      option("schema/invalid-type", "/limits/maxJsonDepth"),
    ]);
    const importLimits = { limits: { maxSlides: 1, maxXmlDepth: 4 } } as Parameters<
      typeof unpackBundle
    >[1];
    expect((await unpackBundle(packed.value, importLimits)).ok).toBe(true);
  });

  it("CR2: admitAsset and the memory store", async () => {
    const png = makePng(2, 2, () => [1, 2, 3]);
    expect(summary(await admitAsset(png, { limits: { maxBytes: -1 } }))).toEqual([
      option("schema/invalid-value", "/limits/maxBytes"),
    ]);
    const store = createMemoryAssetStore({ limits: { maxPixels: Number.NaN } });
    expect(summary(await store.put(png))).toEqual([
      option("schema/invalid-type", "/limits/maxPixels"),
    ]);
  });

  it("CR2: openZip and parseXml", () => {
    const zip = writeZip([{ name: "a.txt", data: new Uint8Array(1), compress: false }]);
    const unknown = { limits: { maxSlides: 1 } } as unknown as Parameters<typeof openZip>[1];
    expect(summary(openZip(zip, unknown))).toEqual([
      option("schema/unknown-field", "/limits/maxSlides"),
    ]);
    const xml = new TextEncoder().encode("<r/>");
    expect(summary(parseXml(xml, { limits: { maxXmlDepth: Number.POSITIVE_INFINITY } }))).toEqual([
      option("schema/invalid-type", "/limits/maxXmlDepth"),
    ]);
  });
});

describe("F4: one home for the protective-layer defaults", () => {
  it("F4: import and bundle share the JSON limit defaults", () => {
    expect(DEFAULT_IMPORT_LIMITS).toMatchObject(DEFAULT_JSON_LIMITS);
    expect(DEFAULT_BUNDLE_LIMITS).toEqual({ ...DEFAULT_ZIP_LIMITS, ...DEFAULT_JSON_LIMITS });
  });
});
