/**
 * 14-mcp.md, `asset_add` and its criteria: cleaned bytes and the core's id, the same bytes
 * give the same id, a full catalogue is `mcp/limit-exceeded`, gate refusals are
 * `mcp/operation-failed` with `asset/*` diagnostics, the byte-source rules of
 * "Рабочая область" and "Лимиты", and the asset is usable by a following change.
 */
import { admitAsset } from "lilideck";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { DeckChangeEvent, LilideckMcpOptions } from "../src/types.ts";
import { GPS_LATITUDE_BYTES, geotaggedJpeg, indexOfBytes } from "./support/binary_files.ts";
import { makePng, tinyPng, toBase64 } from "./support/fixtures.ts";
import { connect, expectError, expectOk, type Session } from "./support/harness.ts";
import { pictureSlide, storeContext } from "./support/stored_decks.ts";
import { createMemoryWorkspace } from "./support/workspace.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options?: LilideckMcpOptions): Promise<Session> {
  session = await connect(options);
  return session;
}

async function newDeck(s: Session): Promise<string> {
  return expectOk(await s.call("deck_create", { title: "Pictures" })).deckId as string;
}

const context = storeContext();

describe("asset_add", () => {
  it("stores the cleaned bytes of a geotagged picture under the id of the core gate", async () => {
    const store = createMemoryDeckStore();
    const events: DeckChangeEvent[] = [];
    const s = await open({ store, hooks: { onDeckChange: (e) => void events.push(e) } });
    const deckId = await newDeck(s);
    const jpeg = geotaggedJpeg();
    expect(indexOfBytes(jpeg, GPS_LATITUDE_BYTES)).toBeGreaterThan(0);

    const value = expectOk(await s.call("asset_add", { deckId, base64: toBase64(jpeg) }));
    const gate = await admitAsset(jpeg);
    if (!gate.ok) expect.fail("the core gate rejected the test picture");
    expect(value).toEqual({
      deckId,
      asset: { id: gate.value.ref.id, ...gate.value.ref.meta },
      diagnostics: gate.diagnostics,
    });
    expect(value.asset).toMatchObject({ type: "image/jpeg", width: 16, height: 8 });

    const stored = await store.getAsset(deckId, gate.value.ref.id, context);
    expect(stored).toEqual(gate.value.bytes);
    expect(indexOfBytes(stored!, GPS_LATITUDE_BYTES)).toBe(-1);
    expect(stored).not.toEqual(jpeg);

    // No revision change and no onDeckChange.
    expect((await store.head(deckId, context))?.revision).toBe(1);
    expect(events.map((e) => e.type)).toEqual(["created"]);
  });

  it("the same bytes again give the same id and one catalogue entry", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const deckId = await newDeck(s);
    const base64 = toBase64(tinyPng());
    const first = expectOk(await s.call("asset_add", { deckId, base64 }));
    const second = expectOk(await s.call("asset_add", { deckId, base64 }));
    expect(second.asset).toEqual(first.asset);
    expect(await store.listAssets(deckId, context)).toHaveLength(1);
  });

  it("a full catalogue refuses a new picture with mcp/limit-exceeded and takes known bytes", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store, limits: { maxAssetsPerDeck: 2 } });
    const deckId = await newDeck(s);
    const red = toBase64(makePng(2, 2, [255, 0, 0]));
    expectOk(await s.call("asset_add", { deckId, base64: red }));
    expectOk(await s.call("asset_add", { deckId, base64: toBase64(makePng(2, 2, [0, 255, 0])) }));
    const error = expectError(
      await s.call("asset_add", { deckId, base64: toBase64(makePng(2, 2, [0, 0, 255])) }),
      "mcp/limit-exceeded",
    );
    expect(error.data).toEqual({ limit: "maxAssetsPerDeck" });
    expect(await store.listAssets(deckId, context)).toHaveLength(2);
    expectOk(await s.call("asset_add", { deckId, base64: red }));
  });

  it("concurrent calls respect maxAssetsPerDeck: the catalogue check runs under the deck lock", async () => {
    const memory = createMemoryDeckStore();
    // A slow catalogue read gives concurrent calls every chance to interleave.
    const store = {
      ...memory,
      listAssets: async (...args: Parameters<typeof memory.listAssets>) => {
        const refs = await memory.listAssets(...args);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return refs;
      },
    };
    const s = await open({ store, limits: { maxAssetsPerDeck: 2 } });
    const deckId = await newDeck(s);
    const outcomes = await Promise.all(
      [10, 60, 110, 160, 210].map((red) =>
        s.call("asset_add", { deckId, base64: toBase64(makePng(2, 2, [red, 0, 0])) }),
      ),
    );
    expect(outcomes.filter((o) => o.ok)).toHaveLength(2);
    for (const o of outcomes.filter((o) => !o.ok)) expectError(o, "mcp/limit-exceeded");
    expect(await memory.listAssets(deckId, context)).toHaveLength(2);
  });

  it("a gate refusal is mcp/operation-failed with the asset/* diagnostics", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const deckId = await newDeck(s);
    const text = toBase64(new TextEncoder().encode("not a picture at all"));
    const error = expectError(
      await s.call("asset_add", { deckId, base64: text }),
      "mcp/operation-failed",
    );
    expect(error.diagnostics?.length).toBeGreaterThan(0);
    expect(error.diagnostics?.[0]?.code).toMatch(/^asset\//);
    expect(await store.listAssets(deckId, context)).toEqual([]);
  });

  it("reads file from the workspace; without one it is mcp/unsupported", async () => {
    const workspace = createMemoryWorkspace({ "photo.png": tinyPng() });
    const s = await open({ workspace });
    const deckId = await newDeck(s);
    const value = expectOk(await s.call("asset_add", { deckId, file: "photo.png" }));
    expect(value.asset).toMatchObject({ type: "image/png", width: 2, height: 2 });
    expectError(await s.call("asset_add", { deckId, file: "missing.png" }), "mcp/file-not-found");
    await s.close();

    const bare = await open();
    const other = await newDeck(bare);
    expectError(
      await bare.call("asset_add", { deckId: other, file: "photo.png" }),
      "mcp/unsupported",
    );
  });

  it("a workspace file larger than maxFileBytes is mcp/limit-exceeded", async () => {
    const workspace = createMemoryWorkspace({ "photo.png": tinyPng() });
    const s = await open({ workspace, limits: { maxFileBytes: 10 } });
    const deckId = await newDeck(s);
    const error = expectError(
      await s.call("asset_add", { deckId, file: "photo.png" }),
      "mcp/limit-exceeded",
    );
    expect(error.data).toEqual({ limit: "maxFileBytes" });
  });

  it("checks base64 strictly and against maxInlineBytes; exactly one of file and base64", async () => {
    const png = tinyPng();
    const s = await open({ limits: { maxInlineBytes: png.length - 1 } });
    const deckId = await newDeck(s);
    const base64 = toBase64(png);
    for (const bad of [`${base64.slice(0, 8)} ${base64.slice(8)}`, `${base64.slice(0, -4)}!!==`]) {
      const error = expectError(
        await s.call("asset_add", { deckId, base64: bad }),
        "mcp/invalid-arguments",
      );
      expect(error.diagnostics?.[0]?.path).toBe("/base64");
    }
    const large = expectError(await s.call("asset_add", { deckId, base64 }), "mcp/limit-exceeded");
    expect(large.data).toEqual({ limit: "maxInlineBytes" });
    expectError(
      await s.call("asset_add", { deckId, base64, file: "photo.png" }),
      "mcp/invalid-arguments",
    );
    expectError(await s.call("asset_add", { deckId }), "mcp/invalid-arguments");
  });

  it("the asset becomes usable: deck_apply with a slide that references it succeeds", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const deckId = await newDeck(s);
    const added = expectOk(
      await s.call("asset_add", { deckId, base64: toBase64(geotaggedJpeg()) }),
    );
    // Not in the manifest yet: the operation that references the picture brings it in.
    expect(Object.keys((await store.get(deckId, context))!.deck.assets)).toEqual([]);
    const applied = expectOk(
      await s.call("deck_apply", { deckId, ops: [pictureSlide(added.asset.id)] }),
    );
    expect(applied).toMatchObject({ revision: 2, changed: true, slideCount: 1 });
    expect(Object.keys((await store.get(deckId, context))!.deck.assets)).toEqual([added.asset.id]);
    const outline = expectOk(await s.call("deck_outline", { deckId }));
    expect(outline.revision).toBe(2);
    expect(Object.keys(outline.assets)).toEqual([added.asset.id]);
  });
});
