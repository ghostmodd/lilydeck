// 08 criterion: fuzzing the gate and the container on randomly corrupted reference files
// gives neither exceptions nor hangs within the budget (FUZZ_SECONDS).
import fc from "fast-check";
import { expect, it } from "vitest";
import { admitAsset } from "../../src/assets/gate.ts";
import { createMemoryAssetStore } from "../../src/assets/memory_store.ts";
import { packBundle, unpackBundle } from "../../src/bundle/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { FORMAT_VERSION } from "../../src/schema/version.ts";
import { referenceGif, referenceJpeg, referencePng } from "../support/images.ts";
import { FUZZ_MS, budget } from "./budget.ts";

const timeout = FUZZ_MS + 30_000;

function corrupt(file: Uint8Array): fc.Arbitrary<Uint8Array> {
  const changes = fc.array(
    fc.tuple(fc.nat({ max: file.length - 1 }), fc.integer({ min: 0, max: 255 })),
    { minLength: 1, maxLength: 16 },
  );
  const cut = fc.nat({ max: file.length });
  return fc.oneof(
    changes.map((list) => {
      const bytes = file.slice();
      for (const [at, value] of list) bytes[at] = value;
      return bytes;
    }),
    cut.map((n) => file.slice(0, n)),
    fc
      .tuple(cut, fc.uint8Array({ maxLength: 64 }))
      .map(([n, insert]) =>
        Uint8Array.from([...file.subarray(0, n), ...insert, ...file.subarray(n)]),
      ),
  );
}

const resultInvariant = (result: { ok: boolean; diagnostics: { severity: string }[] }) =>
  expect(result.ok).toBe(!result.diagnostics.some((d) => d.severity === "error"));

it(
  "02/08: the gate never throws on corrupted reference files, and what it admits is idempotent",
  async () => {
    const files = fc.constantFrom(referenceJpeg(), referencePng(), referenceGif()).chain(corrupt);
    await fc.assert(
      fc.asyncProperty(files, async (bytes) => {
        const result = await admitAsset(bytes);
        resultInvariant(result);
        if (result.ok) {
          const again = await admitAsset(result.value.bytes);
          expect(again.ok && again.value.bytes).toEqual(result.value.bytes);
        }
      }),
      budget,
    );
  },
  timeout,
);

it(
  "02/08: unpackBundle never throws on corrupted containers",
  async () => {
    const store = createMemoryAssetStore();
    const put = await store.put(referenceJpeg());
    if (!put.ok) throw new Error("rejected");
    const deck = {
      version: FORMAT_VERSION,
      size: { w: 960, h: 540 },
      assets: { [put.value.id]: put.value.meta },
      slides: [{ id: "s1", background: { image: put.value.id }, elements: [] }],
    } as unknown as Deck;
    const packed = await packBundle(deck, store);
    if (!packed.ok) throw new Error("not packed");
    await fc.assert(
      fc.asyncProperty(corrupt(packed.value), async (bytes) => {
        resultInvariant(await unpackBundle(bytes));
      }),
      budget,
    );
  },
  timeout,
);
