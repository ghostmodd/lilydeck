// Property tests: hostile bytes never make the reader throw (10-diagnostics, rules).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { openZip } from "./open_zip.ts";
import { writeZip } from "./write_zip.ts";

const encoder = new TextEncoder();
const valid = writeZip([
  { name: "[Content_Types].xml", data: encoder.encode("<Types/>".repeat(20)), compress: true },
  { name: "ppt/media/a.png", data: new Uint8Array(64).fill(7), compress: false },
  { name: "ppt/slides/slide1.xml", data: encoder.encode("<p:sld/>".repeat(50)), compress: true },
]);

async function readAll(bytes: Uint8Array): Promise<void> {
  const opened = openZip(bytes);
  if (!opened.ok) {
    expect(opened.diagnostics[0]?.severity).toBe("error");
    return;
  }
  for (const entry of opened.value.entries) {
    const result = await opened.value.read(entry);
    expect(result.ok || result.diagnostics.length > 0).toBe(true);
  }
}

describe("zip reader robustness", () => {
  it("never throws on random bytes", async () => {
    await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 512 }), readAll));
  });

  it("never throws on random bytes behind a zip signature", async () => {
    const signed = fc
      .uint8Array({ maxLength: 512 })
      .map((tail) => new Uint8Array([0x50, 0x4b, 3, 4, ...tail]));
    await fc.assert(fc.asyncProperty(signed, readAll));
  });

  it("never throws on truncated archives", async () => {
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: valid.length }), (cut) => readAll(valid.subarray(0, cut))),
    );
  });

  it("never throws on archives with corrupted bytes", async () => {
    const corruption = fc.array(
      fc.tuple(fc.nat({ max: valid.length - 1 }), fc.integer({ min: 0, max: 255 })),
      {
        minLength: 1,
        maxLength: 8,
      },
    );
    await fc.assert(
      fc.asyncProperty(corruption, async (changes) => {
        const bytes = valid.slice();
        for (const [index, value] of changes) bytes[index] = value;
        await readAll(bytes);
      }),
      { numRuns: 300 },
    );
  });
});
