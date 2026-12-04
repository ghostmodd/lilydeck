// 02-assets.md, "Сверка с байтами": verifyAssetBytes and compareAssetRef.
import { describe, expect, it } from "vitest";
import { referenceJpeg, tinyGif, tinyJpeg, tinyPng } from "../../test/support/images.ts";
import { admitAsset } from "./gate.ts";
import { verifyAssetBytes } from "./verify.ts";

async function cleaned(bytes: Uint8Array) {
  const result = await admitAsset(bytes);
  if (!result.ok) throw new Error("rejected");
  return result.value;
}

describe("verifyAssetBytes", () => {
  it("honest bytes and manifest entry: no diagnostics", async () => {
    const { ref, bytes } = await cleaned(referenceJpeg());
    expect(await verifyAssetBytes(ref.id, ref.meta, bytes)).toEqual([]);
  });

  it("reports the first differing field in data.field, with the manifest path", async () => {
    const { ref, bytes } = await cleaned(referenceJpeg());
    const cases = [
      [{ ...ref.meta, type: "image/png" as const }, "type"],
      [{ ...ref.meta, bytes: ref.meta.bytes + 1 }, "bytes"],
      [{ ...ref.meta, width: 999, height: 999 }, "width"],
      [{ ...ref.meta, height: 999 }, "height"],
      [{ ...ref.meta, orientation: 3 as const }, "orientation"],
    ] as const;
    for (const [meta, field] of cases) {
      expect(await verifyAssetBytes(ref.id, meta, bytes)).toEqual([
        expect.objectContaining({
          code: "asset/mismatch",
          path: `/assets/${ref.id}`,
          data: expect.objectContaining({ field }),
        }),
      ]);
    }
    const { orientation: _, ...withoutOrientation } = ref.meta;
    const [missing] = await verifyAssetBytes(ref.id, withoutOrientation, bytes);
    expect(missing?.data).toEqual({ field: "orientation", expected: null, actual: 6 });
  });

  it("bytes of another asset under this id: field id", async () => {
    const png = await cleaned(tinyPng());
    const gif = await cleaned(tinyGif());
    const [d] = await verifyAssetBytes(png.ref.id, png.ref.meta, gif.bytes);
    expect(d?.code).toBe("asset/mismatch");
    expect(d?.data).toEqual({ field: "id", expected: png.ref.id, actual: gif.ref.id });
  });

  it("uncleaned bytes are a mismatch of id even if they clean to the right asset", async () => {
    const { ref } = await cleaned(referenceJpeg());
    const [d] = await verifyAssetBytes(ref.id, ref.meta, referenceJpeg());
    expect(d?.code).toBe("asset/mismatch");
    expect(d?.data?.["field"]).toBe("id");
  });

  it("bytes the gate rejects: the gate error with the manifest path", async () => {
    const { ref } = await cleaned(tinyJpeg());
    const diagnostics = await verifyAssetBytes(ref.id, ref.meta, tinyJpeg().subarray(0, 20));
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "asset/corrupt", path: `/assets/${ref.id}` }),
    ]);
  });

  it("limits can be passed for stores with larger limits", async () => {
    const { ref, bytes } = await cleaned(tinyPng());
    const strict = await verifyAssetBytes(ref.id, ref.meta, bytes, { limits: { maxBytes: 10 } });
    expect(strict[0]?.code).toBe("asset/too-large");
  });
});
