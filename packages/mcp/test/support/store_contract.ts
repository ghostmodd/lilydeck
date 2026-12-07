/**
 * The contract suite of `DeckStore` (14-mcp.md, "Хранилища и рабочая область": the shared
 * set of tests that both the in-memory and the on-disk store pass). Call
 * `runStoreContract("name", factory)` inside a test file; `factory` returns a fresh store
 * and an optional cleanup.
 */
import { admitAsset, createDeck, type Deck } from "lilideck";
import { afterEach, describe, expect, it } from "vitest";
import { ToolError } from "../../src/errors.ts";
import { createCallStore } from "../../src/stores/checked_store.ts";
import type { DeckStore, StoreContext, StoredAsset } from "../../src/types.ts";
import { makePng, tinyPng } from "./fixtures.ts";

export const context: StoreContext = {
  principal: { id: "alice" },
  signal: new AbortController().signal,
};

/** The store context of another principal. */
export const contextOf = (id: string): StoreContext => ({
  principal: { id },
  signal: context.signal,
});

export interface StoreUnderTest {
  store: DeckStore;
  cleanup?: () => Promise<void>;
}

export async function asset(bytes: Uint8Array = tinyPng()): Promise<StoredAsset> {
  const admitted = await admitAsset(bytes);
  if (!admitted.ok) throw new Error("The asset gate rejected the fixture.");
  return { ref: admitted.value.ref, bytes: admitted.value.bytes };
}

export function deckWithSlides(count: number): Deck {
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

/** Text decoded from base64 or base64url (padding optional); `""` when it does not decode. */
function decoded(text: string): string {
  const standard = text.replace(/-/g, "+").replace(/_/g, "/");
  try {
    const binary = atob(standard.padEnd(Math.ceil(standard.length / 4) * 4, "="));
    return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
}

/** Base64url of UTF-8 text without padding. */
function toBase64Url(text: string): string {
  const binary = String.fromCharCode(...new TextEncoder().encode(text));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function runStoreContract(name: string, factory: () => Promise<StoreUnderTest>): void {
  describe(`DeckStore contract: ${name}`, () => {
    const cleanups: (() => Promise<void>)[] = [];
    afterEach(async () => {
      for (const cleanup of cleanups.splice(0)) await cleanup();
    });
    async function fresh(): Promise<DeckStore> {
      const made = await factory();
      if (made.cleanup !== undefined) cleanups.push(made.cleanup);
      return made.store;
    }

    it("creates a deck with its assets: record and assets are visible together", async () => {
      const store = await fresh();
      const a = await asset(makePng(3, 3));
      const b = await asset(makePng(4, 4));
      const record = await store.create(
        {
          deck: deckWithSlides(2),
          title: "Q3",
          template: "default",
          owner: "alice",
          assets: [a, b],
        },
        context,
      );
      expect(record.id).toMatch(/^d_[A-Za-z0-9_-]{16}$/);
      expect(record.revision).toBe(1);
      expect(record.meta).toMatchObject({ title: "Q3", template: "default", owner: "alice" });
      expect(record.meta.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(record.meta.updatedAt).toBe(record.meta.createdAt);
      expect(await store.get(record.id, context)).toEqual(record);
      expect(await store.listAssets(record.id, context)).toEqual([a.ref, b.ref]);
      expect(await store.getAsset(record.id, a.ref.id, context)).toEqual(a.bytes);
      expect(await store.getAsset(record.id, b.ref.id, context)).toEqual(b.bytes);
    });

    it("keeps one copy of an asset given twice at creation and leaves out absent meta", async () => {
      const store = await fresh();
      const a = await asset();
      const record = await store.create(
        { deck: deckWithSlides(1), owner: "alice", assets: [a, a] },
        context,
      );
      expect(record.meta).not.toHaveProperty("title");
      expect(record.meta).not.toHaveProperty("template");
      expect(await store.listAssets(record.id, context)).toEqual([a.ref]);
    });

    it("gives a summary without the deck", async () => {
      const store = await fresh();
      const record = await store.create(
        { deck: deckWithSlides(3), title: "T", owner: "alice", assets: [] },
        context,
      );
      expect(await store.head(record.id, context)).toEqual({
        id: record.id,
        revision: 1,
        meta: record.meta,
        slideCount: 3,
      });
      expect(await store.head("d_missingmissing00", context)).toBeUndefined();
      expect(await store.get("d_missingmissing00", context)).toBeUndefined();
    });

    it("updates by compare-and-swap: revision +1, updatedAt moves, conflict, not-found", async () => {
      const store = await fresh();
      const record = await store.create(
        { deck: deckWithSlides(1), owner: "alice", assets: [] },
        context,
      );
      const updated = await store.update(
        record.id,
        { deck: deckWithSlides(3), expectedRevision: 1 },
        context,
      );
      expect(updated.ok).toBe(true);
      if (!updated.ok) return;
      expect(updated.record.revision).toBe(2);
      expect(updated.record.meta.createdAt).toBe(record.meta.createdAt);
      expect(updated.record.meta.updatedAt > record.meta.updatedAt).toBe(true);
      expect(updated.record.deck.slides).toHaveLength(3);
      expect(await store.get(record.id, context)).toEqual(updated.record);
      expect((await store.head(record.id, context))?.slideCount).toBe(3);
      expect(
        await store.update(record.id, { deck: deckWithSlides(1), expectedRevision: 1 }, context),
      ).toEqual({ ok: false, reason: "conflict" });
      expect(
        await store.update(
          "d_missingmissing00",
          { deck: deckWithSlides(1), expectedRevision: 1 },
          context,
        ),
      ).toEqual({ ok: false, reason: "not-found" });
      expect((await store.head(record.id, context))?.revision).toBe(2);
    });

    it("gives one success and one conflict to two concurrent updates of one revision", async () => {
      const store = await fresh();
      const record = await store.create(
        { deck: deckWithSlides(1), owner: "alice", assets: [] },
        context,
      );
      const answers = await Promise.all(
        [2, 3, 4, 5].map((count) =>
          store.update(record.id, { deck: deckWithSlides(count), expectedRevision: 1 }, context),
        ),
      );
      expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
      expect(answers.filter((answer) => !answer.ok && answer.reason === "conflict")).toHaveLength(
        3,
      );
      expect((await store.head(record.id, context))?.revision).toBe(2);
    });

    it("deletes a deck with its assets", async () => {
      const store = await fresh();
      const picture = await asset();
      const record = await store.create(
        { deck: deckWithSlides(1), owner: "alice", assets: [picture] },
        context,
      );
      expect(await store.delete(record.id, context)).toBe(true);
      expect(await store.delete(record.id, context)).toBe(false);
      expect(await store.head(record.id, context)).toBeUndefined();
      expect(await store.get(record.id, context)).toBeUndefined();
      expect(await store.getAsset(record.id, picture.ref.id, context)).toBeUndefined();
      expect(await store.listAssets(record.id, context)).toEqual([]);
      expect(await store.putAsset(record.id, picture, context)).toBe(false);
      expect(await store.delete("d_missingmissing00", context)).toBe(false);
    });

    it("lists in a stable order with a cursor, never more than the limit", async () => {
      const store = await fresh();
      const ids: string[] = [];
      for (let i = 0; i < 7; i++) {
        const record = await store.create(
          { deck: deckWithSlides(i), owner: "alice", assets: [] },
          context,
        );
        ids.push(record.id);
      }
      await store.delete(ids[1] as string, context);
      const expected = ids.filter((_, i) => i !== 1);

      const all = await store.list({ limit: 50 }, context);
      expect(all.decks.map((d) => d.id)).toEqual(expected);
      expect(all.nextCursor).toBeUndefined();
      expect(all.decks[0]).toMatchObject({ revision: 1, slideCount: 0 });

      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await store.list(
          cursor === undefined ? { limit: 2 } : { limit: 2, cursor },
          context,
        );
        expect(page.decks.length).toBeLessThanOrEqual(2);
        seen.push(...page.decks.map((d) => d.id));
        cursor = page.nextCursor;
        pages++;
      } while (cursor !== undefined && pages < 10);
      expect(seen).toEqual(expected);
      expect(pages).toBe(3);

      const exact = await store.list({ limit: 6 }, context);
      expect(exact.decks).toHaveLength(6);
      expect(exact.nextCursor).toBeUndefined();

      await expect(store.list({ limit: 2, cursor: "garbage" }, context)).rejects.toBeInstanceOf(
        ToolError,
      );
      expect(await (await fresh()).list({ limit: 5 }, context)).toEqual({ decks: [] });
    });

    it("gives cursors that carry nothing about the decks and refuses cursors it never issued", async () => {
      /** Three decks, then the cursor after the first one. */
      async function cursorOf(store: DeckStore) {
        const records = [];
        for (let i = 0; i < 3; i++) {
          records.push(
            await store.create({ deck: deckWithSlides(i), owner: "alice", assets: [] }, context),
          );
        }
        const page = await store.list({ limit: 1 }, context);
        expect(page.decks.map((d) => d.id)).toEqual([records[0]?.id]);
        expect(typeof page.nextCursor).toBe("string");
        return { records, cursor: page.nextCursor as string };
      }
      const store = await fresh();
      const { records, cursor } = await cursorOf(store);

      // Neither as given nor decoded does the cursor name a deck, a creation time or a count.
      // A prefix may hide the encoded part, so every alignment is decoded.
      const views = [cursor, ...[0, 1, 2, 3].map((skip) => decoded(cursor.slice(skip)))];
      for (const record of records) {
        const created = record.meta.createdAt;
        const secrets = [
          record.id,
          record.id.slice(2),
          created,
          created.slice(0, 19),
          String(Date.parse(created)),
        ];
        for (const view of views) {
          for (const secret of secrets) expect(view, secret).not.toContain(secret);
        }
      }
      // Not the old counter form.
      expect(cursor).not.toMatch(/^c?\d+$/);
      // A second store given the same decks hands out another cursor: nothing is derived.
      const other = await cursorOf(await fresh());
      expect(other.cursor).not.toBe(cursor);

      // The cursor works, and keeps working when used again.
      const second = await store.list({ limit: 5, cursor }, context);
      expect(second.decks.map((d) => d.id)).toEqual([records[1]?.id, records[2]?.id]);
      expect(await store.list({ limit: 5, cursor }, context)).toEqual(second);

      // Cursors this store never issued: garbage, another store's, forged in the old forms.
      const forged = [
        "garbage",
        other.cursor,
        `c${records[0]?.id}`,
        `c${toBase64Url(`${records[0]?.meta.createdAt}|${records[0]?.id}`)}`,
        "c1",
        cursor.slice(0, -1),
      ];
      for (const value of forged) {
        const refused = await store.list({ limit: 5, cursor: value }, context).then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(refused, value).toBeInstanceOf(ToolError);
        expect((refused as ToolError).code, value).toBe("mcp/invalid-arguments");
      }
    });

    /** The ToolError a `list` call fails with, or `undefined` when it succeeds. */
    const refusalOf = (store: DeckStore, cursor: string, as: StoreContext) =>
      store.list({ limit: 5, cursor }, as).then(
        () => undefined,
        (error: unknown) => error,
      );

    /** A store with two decks: every `list({ limit: 1 })` hands out a cursor. */
    async function twoDecks(): Promise<DeckStore> {
      const store = await fresh();
      for (let i = 0; i < 2; i++) {
        await store.create({ deck: deckWithSlides(1), owner: "alice", assets: [] }, context);
      }
      return store;
    }

    const issue = async (store: DeckStore, as: StoreContext) =>
      (await store.list({ limit: 1 }, as)).nextCursor as string;

    it("remembers a cursor for the principal it was issued to and refuses it to another", async () => {
      const store = await twoDecks();
      const alice = contextOf("alice");
      const bob = contextOf("bob");
      const aliceCursor = await issue(store, alice);
      const bobCursor = await issue(store, bob);
      for (const [cursor, as] of [
        [aliceCursor, bob],
        [bobCursor, alice],
      ] as const) {
        const refused = await refusalOf(store, cursor, as);
        expect(refused).toBeInstanceOf(ToolError);
        expect((refused as ToolError).code).toBe("mcp/invalid-arguments");
        // Exactly the refusal of a cursor never issued.
        expect((refused as ToolError).message).toBe(
          ((await refusalOf(store, "never-issued", as)) as ToolError).message,
        );
      }
      // The refusal does not spend the cursor: its owner still uses it, repeatedly.
      for (const [cursor, as] of [
        [aliceCursor, alice],
        [bobCursor, bob],
        [aliceCursor, alice],
      ] as const) {
        expect((await store.list({ limit: 5, cursor }, as)).decks).toHaveLength(1);
      }
    });

    it("keeps the last 100 cursors of each principal; one cannot push out another's", async () => {
      const store = await twoDecks();
      const alice = contextOf("alice");
      const bob = contextOf("bob");
      const bobCursor = await issue(store, bob);
      const aliceCursors: string[] = [];
      for (let i = 0; i < 101; i++) aliceCursors.push(await issue(store, alice));
      expect(new Set(aliceCursors).size).toBe(101);
      const oldest = await refusalOf(store, aliceCursors[0] as string, alice);
      expect(oldest).toBeInstanceOf(ToolError);
      expect((oldest as ToolError).code).toBe("mcp/invalid-arguments");
      expect(await refusalOf(store, aliceCursors[1] as string, alice)).toBeUndefined();
      expect(await refusalOf(store, aliceCursors[100] as string, alice)).toBeUndefined();
      expect(await refusalOf(store, bobCursor, bob)).toBeUndefined();
    });

    it("keeps at most 10 000 cursors in all and forgets the oldest first", async () => {
      const store = await twoDecks();
      const first = contextOf("p0");
      const firstCursors = [await issue(store, first), await issue(store, first)];
      // 100 principals with 100 cursors each fill the store; one more cursor pushes out the
      // oldest of all.
      for (let i = 0; i < 98; i++) await issue(store, first);
      for (let p = 1; p < 100; p++) {
        const as = contextOf(`p${p}`);
        for (let i = 0; i < 100; i++) await issue(store, as);
      }
      expect(await refusalOf(store, firstCursors[0] as string, first)).toBeUndefined();
      await issue(store, contextOf("p100"));
      const oldest = await refusalOf(store, firstCursors[0] as string, first);
      expect(oldest).toBeInstanceOf(ToolError);
      expect((oldest as ToolError).code).toBe("mcp/invalid-arguments");
      expect(await refusalOf(store, firstCursors[1] as string, first)).toBeUndefined();
    });

    it("keeps an asset catalogue: putAsset is idempotent, false for a missing deck", async () => {
      const store = await fresh();
      const record = await store.create(
        { deck: deckWithSlides(1), owner: "alice", assets: [] },
        context,
      );
      const a = await asset(makePng(3, 3));
      const b = await asset(makePng(4, 4));
      expect(await store.putAsset(record.id, a, context)).toBe(true);
      expect(await store.putAsset(record.id, a, context)).toBe(true);
      expect(await store.putAsset(record.id, b, context)).toBe(true);
      expect(await store.listAssets(record.id, context)).toEqual([a.ref, b.ref]);
      expect(await store.getAsset(record.id, a.ref.id, context)).toEqual(a.bytes);
      expect(await store.getAsset(record.id, "0".repeat(32), context)).toBeUndefined();
      expect(await store.putAsset("d_missingmissing00", a, context)).toBe(false);
      expect(await store.listAssets("d_missingmissing00", context)).toEqual([]);
      expect(await store.getAsset("d_missingmissing00", a.ref.id, context)).toBeUndefined();
    });

    it("hands out and takes in copies", async () => {
      const store = await fresh();
      const deck = deckWithSlides(1);
      const picture = await asset();
      const record = await store.create({ deck, owner: "alice", assets: [picture] }, context);
      deck.slides.length = 0;
      picture.bytes.fill(0);
      record.deck.slides.length = 0;
      record.meta.owner = "mallory";
      const again = await store.get(record.id, context);
      expect(again?.deck.slides).toHaveLength(1);
      expect(again?.meta.owner).toBe("alice");
      const summary = await store.head(record.id, context);
      (summary as { meta: { owner: string } }).meta.owner = "mallory";
      expect((await store.head(record.id, context))?.meta.owner).toBe("alice");
      const bytes = (await store.getAsset(record.id, picture.ref.id, context)) as Uint8Array;
      expect(bytes[0]).toBe(0x89);
      bytes.fill(0);
      expect((await store.getAsset(record.id, picture.ref.id, context))?.[0]).toBe(0x89);
      const refs = await store.listAssets(record.id, context);
      (refs[0] as { meta: { bytes: number } }).meta.bytes = 1;
      expect((await store.listAssets(record.id, context))[0]).toEqual(picture.ref);
    });

    it("gives answers that pass the server's checks", async () => {
      const store = await fresh();
      const commits: [string, number][] = [];
      const call = createCallStore(store, context, {
        assetGate: undefined,
        onCommit: (id, revision) => commits.push([id, revision]),
      });
      const record = await call.create({
        deck: deckWithSlides(1),
        title: "T",
        template: "default",
        owner: "alice",
        assets: [await asset()],
      });
      expect(await call.head(record.id)).toBeDefined();
      expect(await call.get(record.id)).toEqual(record);
      const updated = await call.update(record.id, {
        deck: deckWithSlides(2),
        expectedRevision: 1,
      });
      expect(updated.ok).toBe(true);
      expect((await call.list({ limit: 10 })).decks).toHaveLength(1);
      expect(await call.listAssets(record.id)).toHaveLength(1);
      expect(await call.putAsset(record.id, await asset(makePng(5, 5)))).toBe(true);
      expect(await call.delete(record.id)).toBe(true);
      expect(commits.map(([, revision]) => revision)).toEqual([1, 2, 2, 2]);
    });
  });
}
