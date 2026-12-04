// Property tests: unpackBundle never throws on hostile bytes (10-diagnostics, rules).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { referencePng } from "../../test/support/images.ts";
import { createMemoryAssetStore } from "../assets/index.ts";
import type { Deck } from "../schema/deck.ts";
import { FORMAT_VERSION } from "../schema/version.ts";
import { packBundle, unpackBundle } from "./index.ts";

async function validBundle(): Promise<Uint8Array> {
  const store = createMemoryAssetStore();
  const put = await store.put(referencePng());
  if (!put.ok) throw new Error("rejected");
  const deck = {
    version: FORMAT_VERSION,
    size: { w: 960, h: 540 },
    assets: { [put.value.id]: put.value.meta },
    slides: [{ id: "s1", background: { image: put.value.id }, elements: [] }],
  } as unknown as Deck;
  const packed = await packBundle(deck, store);
  if (!packed.ok) throw new Error("not packed");
  return packed.value;
}

async function check(bytes: Uint8Array): Promise<void> {
  const result = await unpackBundle(bytes);
  expect(result.ok).toBe(!result.diagnostics.some((d) => d.severity === "error"));
}

describe("unpackBundle robustness", () => {
  it("never throws on random bytes", async () => {
    await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 256 }), check), { numRuns: 200 });
  });

  it("never throws on truncated or corrupted containers", async () => {
    const bundle = await validBundle();
    const cut = fc.nat({ max: bundle.length }).map((n) => bundle.subarray(0, n));
    const changed = fc
      .array(fc.tuple(fc.nat({ max: bundle.length - 1 }), fc.integer({ min: 0, max: 255 })), {
        minLength: 1,
        maxLength: 8,
      })
      .map((changes) => {
        const bytes = bundle.slice();
        for (const [at, value] of changes) bytes[at] = value;
        return bytes;
      });
    await fc.assert(fc.asyncProperty(fc.oneof(cut, changed), check), { numRuns: 300 });
  });
});
