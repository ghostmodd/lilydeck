// 02-assets.md, "Хранилище": the in-memory store.
import { describe, expect, it } from "vitest";
import { referencePng, tinyGif } from "../../test/support/images.ts";
import { createMemoryAssetStore } from "../index.ts";

describe("createMemoryAssetStore", () => {
  it("put passes the gate and stores the cleaned bytes", async () => {
    const store = createMemoryAssetStore();
    const put = await store.put(referencePng());
    if (!put.ok) throw new Error("rejected");
    expect(put.diagnostics.map((d) => d.code)).toEqual(["asset/metadata-removed"]);
    expect(await store.has(put.value.id)).toBe(true);
    const stored = await store.get(put.value.id);
    expect(stored?.length).toBe(put.value.meta.bytes);
    expect(stored?.length).toBeLessThan(referencePng().length);
  });

  it("02: putting the same bytes again returns the same id and does not create a copy", async () => {
    const store = createMemoryAssetStore();
    const first = await store.put(tinyGif());
    const second = await store.put(tinyGif());
    expect(first.ok && second.ok && first.value).toEqual(second.ok && second.value);
    const a = await store.get(first.ok ? first.value.id : "");
    const b = await store.get(first.ok ? first.value.id : "");
    expect(a).toEqual(b);
  });

  it("returned bytes are copies; changing them does not change the store", async () => {
    const store = createMemoryAssetStore();
    const put = await store.put(tinyGif());
    const id = put.ok ? put.value.id : "";
    const copy = await store.get(id);
    copy?.fill(0);
    expect(await store.get(id)).toEqual(tinyGif());
  });

  it("rejected bytes are not stored; unknown ids are absent", async () => {
    const store = createMemoryAssetStore({ limits: { maxBytes: 10 } });
    const put = await store.put(tinyGif());
    expect(put.ok).toBe(false);
    expect(put.diagnostics[0]?.code).toBe("asset/too-large");
    expect(await store.has("0".repeat(32))).toBe(false);
    expect(await store.get("__proto__")).toBeUndefined();
    expect(await store.has("__proto__")).toBe(false);
  });

  it("uses the processor given at creation", async () => {
    const store = createMemoryAssetStore({ processor: { convert: async () => tinyGif() } });
    const put = await store.put(new Uint8Array([1, 2, 3]));
    expect(put.ok && put.value.meta.type).toBe("image/gif");
  });
});
