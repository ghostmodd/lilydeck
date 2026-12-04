// Property tests: the gate never throws on hostile bytes, and whatever it admits passes
// again unchanged (02 "Ворота": idempotence; 10-diagnostics: never throw on input).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { referenceGif, referenceJpeg, referencePng } from "../../test/support/images.ts";
import { admitAsset } from "./gate.ts";

const references = [referenceJpeg(), referencePng(), referenceGif()];
const signatures = [
  Uint8Array.of(0xff, 0xd8, 0xff),
  Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  Uint8Array.from("GIF89a", (c) => c.charCodeAt(0)),
];

async function check(bytes: Uint8Array): Promise<void> {
  const result = await admitAsset(bytes);
  expect(result.ok).toBe(!result.diagnostics.some((d) => d.severity === "error"));
  if (!result.ok) {
    expect(result.diagnostics.filter((d) => d.severity === "error")).toHaveLength(1);
    return;
  }
  const again = await admitAsset(result.value.bytes);
  expect(again.ok && again.value.bytes).toEqual(result.value.bytes);
  expect(again.ok && again.value.ref).toEqual(result.value.ref);
}

const reference = fc.constantFrom(...references);

describe("gate robustness", () => {
  it("never throws on random bytes behind each signature", async () => {
    const signed = fc
      .tuple(fc.constantFrom(...signatures), fc.uint8Array({ maxLength: 256 }))
      .map(([signature, tail]) => new Uint8Array([...signature, ...tail]));
    await fc.assert(fc.asyncProperty(signed, check), { numRuns: 300 });
  });

  it("never throws on truncated reference files", async () => {
    const truncated = reference.chain((file) =>
      fc.nat({ max: file.length }).map((cut) => file.subarray(0, cut)),
    );
    await fc.assert(fc.asyncProperty(truncated, check), { numRuns: 300 });
  });

  it("never throws on corrupted reference files; what passes is idempotent", async () => {
    const corrupted = reference.chain((file) =>
      fc
        .array(fc.tuple(fc.nat({ max: file.length - 1 }), fc.integer({ min: 0, max: 255 })), {
          minLength: 1,
          maxLength: 8,
        })
        .map((changes) => {
          const bytes = file.slice();
          for (const [at, value] of changes) bytes[at] = value;
          return bytes;
        }),
    );
    await fc.assert(fc.asyncProperty(corrupted, check), { numRuns: 500 });
  });
});
