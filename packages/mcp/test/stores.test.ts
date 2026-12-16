/**
 * 14-mcp.md, "Хранилище колод": the in-memory store (the contract cases of "Хранилища и
 * рабочая область" for memory; the disk store reuses them), the checked view of a host
 * store, and the per-deck locks.
 */
import { admitAsset, createDeck, type AssetRef, type Deck } from "lilydeck";
import { describe, expect, it } from "vitest";
import { ToolError } from "../src/errors.ts";
import { createCallStore, StoreContractError } from "../src/stores/checked_store.ts";
import { createLocks } from "../src/stores/locks.ts";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { DeckStore, StoreContext, StoredAsset } from "../src/types.ts";
import { makePng, tinyPng } from "./support/fixtures.ts";

const context: StoreContext = { principal: { id: "alice" }, signal: new AbortController().signal };

async function asset(bytes = tinyPng()): Promise<StoredAsset> {
  const admitted = await admitAsset(bytes);
  if (!admitted.ok) throw new Error("gate");
  return { ref: admitted.value.ref, bytes: admitted.value.bytes };
}

function deckWithSlides(count: number): Deck {
  const deck = createDeck();
  for (let i = 1; i <= count; i++) {
    deck.slides.push({
      id: `s${i}`,
      background: { color: "#FFFFFF" },
      elements: [],
    } as Deck["slides"][number]);
  }
  return deck;
}

describe("createMemoryDeckStore", () => {
  it("creates a deck with its assets, gives a summary and reads it back", async () => {
    const store = createMemoryDeckStore();
    const picture = await asset();
    const record = await store.create(
      {
        deck: deckWithSlides(2),
        title: "Q3",
        template: "default",
        owner: "alice",
        assets: [picture],
      },
      context,
    );
    expect(record.id).toMatch(/^d_[A-Za-z0-9_-]{16}$/);
    expect(record.revision).toBe(1);
    expect(record.meta).toMatchObject({ title: "Q3", template: "default", owner: "alice" });
    expect(record.meta.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(await store.head(record.id, context)).toEqual({
      id: record.id,
      revision: 1,
      meta: record.meta,
      slideCount: 2,
    });
    expect(await store.get(record.id, context)).toEqual(record);
    expect(await store.listAssets(record.id, context)).toEqual([picture.ref]);
    expect(await store.getAsset(record.id, picture.ref.id, context)).toEqual(picture.bytes);
    expect(await store.head("d_missing", context)).toBeUndefined();
    expect(await store.get("d_missing", context)).toBeUndefined();
  });

  it("hands out and takes in copies", async () => {
    const store = createMemoryDeckStore();
    const deck = deckWithSlides(1);
    const picture = await asset();
    const record = await store.create({ deck, owner: "alice", assets: [picture] }, context);
    deck.slides.length = 0;
    picture.bytes.fill(0);
    record.deck.slides.length = 0;
    const again = await store.get(record.id, context);
    expect(again?.deck.slides).toHaveLength(1);
    const bytes = (await store.getAsset(record.id, picture.ref.id, context)) as Uint8Array;
    expect(bytes[0]).toBe(0x89);
    bytes.fill(0);
    expect((await store.getAsset(record.id, picture.ref.id, context))?.[0]).toBe(0x89);
  });

  it("updates by compare-and-swap", async () => {
    const store = createMemoryDeckStore();
    const record = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [] },
      context,
    );
    const updated = await store.update(
      record.id,
      { deck: deckWithSlides(3), expectedRevision: 1 },
      context,
    );
    expect(updated.ok && updated.record.revision).toBe(2);
    expect(updated.ok && updated.record.meta.updatedAt > record.meta.updatedAt).toBe(true);
    expect(
      await store.update(record.id, { deck: deckWithSlides(1), expectedRevision: 1 }, context),
    ).toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(
      await store.update("d_missing", { deck: deckWithSlides(1), expectedRevision: 1 }, context),
    ).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect((await store.head(record.id, context))?.slideCount).toBe(3);
  });

  it("deletes a deck with its assets", async () => {
    const store = createMemoryDeckStore();
    const picture = await asset();
    const record = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [picture] },
      context,
    );
    expect(await store.delete(record.id, context)).toBe(true);
    expect(await store.delete(record.id, context)).toBe(false);
    expect(await store.get(record.id, context)).toBeUndefined();
    expect(await store.getAsset(record.id, picture.ref.id, context)).toBeUndefined();
    expect(await store.listAssets(record.id, context)).toEqual([]);
  });

  it("lists in a stable order with a cursor", async () => {
    const store = createMemoryDeckStore();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(
        (await store.create({ deck: deckWithSlides(i), owner: "alice", assets: [] }, context)).id,
      );
    }
    await store.delete(ids[1] as string, context);
    const first = await store.list({ limit: 2 }, context);
    expect(first.decks.map((d) => d.id)).toEqual([ids[0], ids[2]]);
    expect(first.nextCursor).toBeTypeOf("string");
    const second = await store.list({ limit: 2, cursor: first.nextCursor as string }, context);
    expect(second.decks.map((d) => d.id)).toEqual([ids[3], ids[4]]);
    expect(second.nextCursor).toBeUndefined();
    await expect(store.list({ limit: 2, cursor: "garbage" }, context)).rejects.toBeInstanceOf(
      ToolError,
    );
  });

  it("remembers 100 cursors per subject, forgets the subject's oldest first, refuses another subject's", async () => {
    const store = createMemoryDeckStore();
    for (let i = 0; i < 2; i++) {
      await store.create({ deck: deckWithSlides(0), owner: "alice", assets: [] }, context);
    }
    const bob: StoreContext = { ...context, principal: { id: "bob" } };
    const bobs = (await store.list({ limit: 1 }, bob)).nextCursor as string;
    const issued: string[] = [];
    for (let i = 0; i < 101; i++) {
      issued.push((await store.list({ limit: 1 }, context)).nextCursor as string);
    }
    expect(new Set(issued).size).toBe(101);
    await expect(
      store.list({ limit: 1, cursor: issued[0] as string }, context),
    ).rejects.toMatchObject({ code: "mcp/invalid-arguments" });
    for (const cursor of [issued[1], issued[100]]) {
      expect(
        (await store.list({ limit: 1, cursor: cursor as string }, context)).decks,
      ).toHaveLength(1);
    }
    // Alice's hundred cursors did not push Bob's out; neither can use the other's.
    expect((await store.list({ limit: 1, cursor: bobs }, bob)).decks).toHaveLength(1);
    const refused = await store.list({ limit: 1, cursor: bobs }, context).catch((e: unknown) => e);
    const neverIssued = await store
      .list({ limit: 1, cursor: "AAAAAAAAAAAAAAAAAAAAAA" }, context)
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ToolError);
    expect(refused).toEqual(neverIssued);
    await expect(
      store.list({ limit: 1, cursor: issued[100] as string }, bob),
    ).rejects.toMatchObject({ code: "mcp/invalid-arguments" });
  });

  it("remembers at most 10 000 cursors in all, the oldest forgotten first", async () => {
    const store = createMemoryDeckStore();
    for (let i = 0; i < 2; i++) {
      await store.create({ deck: deckWithSlides(0), owner: "alice", assets: [] }, context);
    }
    const as = (id: string): StoreContext => ({ ...context, principal: { id } });
    const first = (await store.list({ limit: 1 }, as("p0"))).nextCursor as string;
    const second = (await store.list({ limit: 1 }, as("p1"))).nextCursor as string;
    for (let i = 2; i < 10_001; i++) await store.list({ limit: 1 }, as(`p${i}`));
    await expect(store.list({ limit: 1, cursor: first }, as("p0"))).rejects.toMatchObject({
      code: "mcp/invalid-arguments",
    });
    expect((await store.list({ limit: 1, cursor: second }, as("p1"))).decks).toHaveLength(1);
  });

  it("keeps an asset catalogue: same id once, false for a missing deck", async () => {
    const store = createMemoryDeckStore();
    const record = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [] },
      context,
    );
    const a = await asset(makePng(3, 3));
    const b = await asset(makePng(4, 4));
    expect(await store.putAsset(record.id, a, context)).toBe(true);
    expect(await store.putAsset(record.id, a, context)).toBe(true);
    expect(await store.putAsset(record.id, b, context)).toBe(true);
    expect((await store.listAssets(record.id, context)).map((r: AssetRef) => r.id)).toEqual([
      a.ref.id,
      b.ref.id,
    ]);
    expect(await store.putAsset("d_missing", a, context)).toBe(false);
  });

  it("holds at most maxDecks decks", async () => {
    const store = createMemoryDeckStore({ maxDecks: 2 });
    for (let i = 0; i < 2; i++)
      await store.create({ deck: deckWithSlides(0), owner: "a", assets: [] }, context);
    const error = await store
      .create({ deck: deckWithSlides(0), owner: "a", assets: [] }, context)
      .catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect(error).toMatchObject({ code: "mcp/limit-exceeded", data: { limit: "maxDecks" } });
  });

  it("checks its options", () => {
    expect(() => createMemoryDeckStore(null as never)).toThrow(TypeError);
    expect(() => createMemoryDeckStore({ maxDecks: 0 })).toThrow(TypeError);
    expect(() => createMemoryDeckStore({ maxDecks: 1.5 })).toThrow(TypeError);
    expect(() => createMemoryDeckStore({ limit: 3 } as never)).toThrow(TypeError);
  });
});

describe("checked store", () => {
  /** A memory store with one method replaced. */
  function broken(patch: Partial<DeckStore>): DeckStore {
    return { ...createMemoryDeckStore(), ...patch };
  }
  const commits: [string, number][] = [];
  const call = (store: DeckStore, signal = context.signal) =>
    createCallStore(
      store,
      { ...context, signal },
      {
        assetGate: undefined,
        onCommit: (id, revision) => commits.push([id, revision]),
      },
    );

  it("passes valid answers and records commits", async () => {
    commits.length = 0;
    const store = call(createMemoryDeckStore());
    const record = await store.create({ deck: deckWithSlides(1), owner: "alice", assets: [] });
    const updated = await store.update(record.id, { deck: deckWithSlides(2), expectedRevision: 1 });
    expect(updated.ok).toBe(true);
    expect(await store.delete(record.id)).toBe(true);
    expect(commits).toEqual([
      [record.id, 1],
      [record.id, 2],
      [record.id, 2],
    ]);
  });

  it("rejects an answer for another id, a revision that does not grow by 1, a date without time, bad asset metadata", async () => {
    const base = createMemoryDeckStore();
    const record = await base.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [] },
      context,
    );
    const summary = (await base.head(record.id, context)) as NonNullable<
      Awaited<ReturnType<DeckStore["head"]>>
    >;
    const cases: [string, Partial<DeckStore>, (s: ReturnType<typeof call>) => Promise<unknown>][] =
      [
        [
          "foreign id in head",
          { head: async () => ({ ...summary, id: "d_other" }) },
          (s) => s.head(record.id),
        ],
        [
          "foreign id in get",
          { get: async () => ({ ...record, id: "d_other" }) },
          (s) => s.get(record.id),
        ],
        [
          "revision +2 after update",
          { update: async () => ({ ok: true, record: { ...record, revision: 3 } }) },
          (s) => s.update(record.id, { deck: record.deck, expectedRevision: 1 }),
        ],
        [
          "date without time",
          {
            head: async () => ({ ...summary, meta: { ...summary.meta, updatedAt: "2026-12-04" } }),
          },
          (s) => s.head(record.id),
        ],
        [
          "empty owner",
          { head: async () => ({ ...summary, meta: { ...summary.meta, owner: "" } }) },
          (s) => s.head(record.id),
        ],
        [
          "revision 0",
          { head: async () => ({ ...summary, revision: 0 }) },
          (s) => s.head(record.id),
        ],
        [
          "bad asset metadata",
          {
            listAssets: async () =>
              [
                {
                  id: "0123456789abcdef0123456789abcdef",
                  meta: { type: "image/bmp", bytes: 1, width: 1, height: 1 },
                },
              ] as never,
          },
          (s) => s.listAssets(record.id),
        ],
        [
          "create with revision 2",
          { create: async () => ({ ...record, revision: 2 }) },
          (s) => s.create({ deck: record.deck, owner: "alice", assets: [] }),
        ],
        ["non-boolean delete", { delete: async () => "yes" as never }, (s) => s.delete(record.id)],
        [
          "bytes that are not a Uint8Array",
          { getAsset: async () => [1, 2] as never },
          (s) => s.getAsset(record.id, "x"),
        ],
        [
          "more decks than asked",
          { list: async () => ({ decks: [summary, summary] }) },
          (s) => s.list({ limit: 1 }),
        ],
      ];
    for (const [name, patch, run] of cases) {
      await expect(run(call(broken(patch))), name).rejects.toBeInstanceOf(StoreContractError);
    }
  });

  it("checks the request signal before every write", async () => {
    const controller = new AbortController();
    controller.abort();
    const store = call(createMemoryDeckStore(), controller.signal);
    await expect(
      store.create({ deck: deckWithSlides(1), owner: "a", assets: [] }),
    ).rejects.toMatchObject({
      code: "mcp/cancelled",
    });
    expect(await store.head("d_x")).toBeUndefined();
  });

  it("puts assets through the gate before the store", async () => {
    const received: StoredAsset[] = [];
    const memory = createMemoryDeckStore();
    const store = call({
      ...memory,
      putAsset: (id, stored, ctx) => {
        received.push(stored);
        return memory.putAsset(id, stored, ctx);
      },
    });
    const record = await store.create({ deck: deckWithSlides(1), owner: "alice", assets: [] });
    const assets = store.assetStore(record.id);
    const put = await assets.put(tinyPng());
    expect(put.ok).toBe(true);
    expect(received).toHaveLength(1);
    expect(await assets.has(received[0]?.ref.id as string)).toBe(true);
    const rejected = await assets.put(new Uint8Array([1, 2, 3]));
    expect(rejected.ok).toBe(false);
    expect(received).toHaveLength(1);
  });
});

describe("createLocks", () => {
  it("runs tasks of one key one at a time, in order, and other keys in parallel", async () => {
    const locks = createLocks();
    const log: string[] = [];
    const task = (name: string, ms: number) => async () => {
      log.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, ms));
      log.push(`end ${name}`);
      if (name === "a2") throw new Error("fails");
      return name;
    };
    const results = await Promise.allSettled([
      locks.run("a", task("a1", 20)),
      locks.run("a", task("a2", 5)),
      locks.run("a", task("a3", 1)),
      locks.run("b", task("b1", 1)),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
    ]);
    expect(log.filter((l) => l.endsWith("a1") || l.endsWith("a2") || l.endsWith("a3"))).toEqual([
      "start a1",
      "end a1",
      "start a2",
      "end a2",
      "start a3",
      "end a3",
    ]);
    expect(log.indexOf("end b1")).toBeLessThan(log.indexOf("end a1"));
  });
});
