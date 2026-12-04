import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { verifyAssetBytes } from "../../src/assets/verify.ts";
import context from "../../src/semantic/fixtures/showcase.context.json" with { type: "json" };
import type { AssetMeta } from "../../src/schema/asset.ts";

const dir = new URL("../../src/semantic/fixtures/", import.meta.url);

describe("03: showcase asset", () => {
  it("03: the showcase picture matches its id and metadata", async () => {
    const pictures = readdirSync(dir).filter((f) => f.endsWith(".png"));
    expect(pictures.map((f) => f.slice(0, -4))).toEqual(Object.keys(context.assets));
    for (const [id, meta] of Object.entries(context.assets)) {
      const bytes = new Uint8Array(readFileSync(new URL(`${id}.png`, dir)));
      expect(await verifyAssetBytes(id, meta as AssetMeta, bytes)).toEqual([]);
    }
  });
});
