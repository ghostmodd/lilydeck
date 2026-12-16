// F2: host stores call the same gate (02-assets.md, "Хранилище"), so it is public.
import { describe, expect, it } from "vitest";
import { referencePng } from "../../test/support/images.ts";
import * as lilydeck from "../index.ts";

describe("F2: the asset gate is exported from `lilydeck`", () => {
  it("F2: a host store built on admitAsset and compareAssetRef matches the memory store", async () => {
    const admitted = await lilydeck.admitAsset(referencePng());
    if (!admitted.ok) throw new Error(JSON.stringify(admitted.diagnostics));
    const put = await lilydeck.createMemoryAssetStore().put(referencePng());
    expect(put.ok && put.value).toEqual(admitted.value.ref);
    const { id, meta } = admitted.value.ref;
    expect(lilydeck.compareAssetRef(id, meta, admitted.value.ref)).toEqual([]);
    expect(
      lilydeck.compareAssetRef(id, { ...meta, width: meta.width + 1 }, admitted.value.ref),
    ).toMatchObject([{ code: "asset/mismatch", data: { field: "width" } }]);
  });
});
