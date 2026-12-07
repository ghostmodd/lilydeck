/**
 * 14-mcp.md, `deck_list`: every entry passes `authorize` with `deck:read`; the page is
 * refilled from following store pages, at most five per call, asking the store for exactly
 * the number still missing; `nextCursor` is the cursor of the last store page. Also the
 * `ownerPolicy` criterion: a second subject sees nothing of the first one's deck.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { AccessRequest, DeckStore, LilideckMcpOptions } from "../src/types.ts";
import {
  connect,
  expectError,
  expectOk,
  type ConnectOptions,
  type Session,
} from "./support/harness.ts";
import { seedDeck, storeContext, titleSlide } from "./support/seed.ts";

const sessions: Session[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
});

async function open(options?: LilideckMcpOptions, how?: ConnectOptions): Promise<Session> {
  const s = await connect(options, how);
  sessions.push(s);
  return s;
}

/** A memory store that records the queries of `list`. */
function recording(): { store: DeckStore; queries: { cursor?: string; limit: number }[] } {
  const memory = createMemoryDeckStore();
  const queries: { cursor?: string; limit: number }[] = [];
  return {
    queries,
    store: {
      ...memory,
      list(query, ctx) {
        queries.push({ ...query });
        return memory.list(query, ctx);
      },
    },
  };
}

/** Seeds decks with these titles, in order; returns their ids. */
async function seedTitles(store: DeckStore, titles: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const title of titles) ids.push(await seedDeck(store, [titleSlide(title)], { title }));
  return ids;
}

/** Allows everything except reading decks whose title starts with "hidden". */
const hideHidden = ({ action, deck }: AccessRequest) =>
  action !== "deck:read" || !(deck?.meta.title ?? "").startsWith("hidden");

const titles = (value: Record<string, unknown>) =>
  (value.decks as { title?: string }[]).map((deck) => deck.title);

describe("deck_list", () => {
  it("lists the decks with their summary", async () => {
    const store = createMemoryDeckStore();
    const [id] = await seedTitles(store, ["Q3"]);
    await seedDeck(store, [titleSlide("x"), titleSlide("y")], { template: "corporate" });
    const s = await open({ store });
    const value = expectOk(await s.call("deck_list"));
    const record = await store.get(id as string, {
      principal: { id: "anonymous" },
      signal: new AbortController().signal,
    });
    expect(value.decks).toEqual([
      {
        deckId: id,
        title: "Q3",
        template: "default",
        slideCount: 1,
        revision: 1,
        updatedAt: record?.meta.updatedAt,
      },
      expect.objectContaining({ template: "corporate", slideCount: 2 }),
    ]);
    expect(value.decks[1].title).toBeUndefined();
    expect(value.nextCursor).toBeUndefined();
  });

  it("leaves out decks authorize denies and refills the page from the following store pages", async () => {
    const { store, queries } = recording();
    await seedTitles(store, ["A", "hidden 1", "hidden 2", "B", "C"]);
    const requests: AccessRequest[] = [];
    const s = await open({
      store,
      auth: {
        authorize: (request) => {
          requests.push(request);
          return hideHidden(request);
        },
      },
    });
    const first = expectOk(await s.call("deck_list", { limit: 2 }));
    expect(titles(first)).toEqual(["A", "B"]);
    expect(queries).toEqual([
      { limit: 2 },
      { cursor: expect.any(String), limit: 1 },
      {
        cursor: expect.any(String),
        limit: 1,
      },
    ]);
    expect(first.nextCursor).toEqual(expect.any(String));
    const reads = requests.filter((r) => r.action === "deck:read");
    expect(reads).toHaveLength(4);
    for (const r of reads) {
      expect(r).toMatchObject({ tool: "deck_list", deckId: r.deck?.id, args: { limit: 2 } });
      expect(r.principal).toEqual({ id: "anonymous" });
      expect(r.request.transport).toBe("memory");
      // A frozen copy of the summary, as the pipeline hands out.
      expect(Object.isFrozen(r.deck)).toBe(true);
      expect(Object.isFrozen(r.deck?.meta)).toBe(true);
    }
    const second = expectOk(await s.call("deck_list", { limit: 2, cursor: first.nextCursor }));
    expect(titles(second)).toEqual(["C"]);
    expect(second.nextCursor).toBeUndefined();
  });

  it("asks for at most five store pages per call", async () => {
    const { store, queries } = recording();
    await seedTitles(store, [...Array.from({ length: 7 }, (_, i) => `hidden ${i}`), "visible"]);
    const s = await open({ store, auth: { authorize: hideHidden } });
    const first = expectOk(await s.call("deck_list", { limit: 1 }));
    expect(first.decks).toEqual([]);
    expect(queries).toHaveLength(5);
    expect(queries.every((q) => q.limit === 1)).toBe(true);
    expect(first.nextCursor).toEqual(expect.any(String));
    queries.length = 0;
    const second = expectOk(await s.call("deck_list", { limit: 1, cursor: first.nextCursor }));
    expect(titles(second)).toEqual(["visible"]);
    expect(queries).toHaveLength(3);
    expect(second.nextCursor).toBeUndefined();
  });

  it("an authorize answer it does not understand is mcp/internal", async () => {
    const store = createMemoryDeckStore();
    await seedTitles(store, ["A"]);
    const s = await open({
      store,
      auth: {
        authorize: (({ action }: AccessRequest) =>
          action === "deck:read" ? "yes" : true) as unknown as () => boolean,
      },
    });
    expectError(await s.call("deck_list"), "mcp/internal");
  });

  it("bounds limit to 1–50, defaults to 20, and the cursor walks every deck once", async () => {
    const store = createMemoryDeckStore();
    const ids = await seedTitles(
      store,
      Array.from({ length: 45 }, (_, i) => `Deck ${i}`),
    );
    const s = await open({ store });
    expectError(await s.call("deck_list", { limit: 0 }), "mcp/invalid-arguments");
    expectError(await s.call("deck_list", { limit: 51 }), "mcp/invalid-arguments");
    expectError(await s.call("deck_list", { cursor: "" }), "mcp/invalid-arguments");
    const page = expectOk(await s.call("deck_list"));
    expect(page.decks).toHaveLength(20);
    expect(expectOk(await s.call("deck_list", { limit: 50 })).decks).toHaveLength(45);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const value = expectOk(
        await s.call("deck_list", { limit: 7, ...(cursor === undefined ? {} : { cursor }) }),
      );
      expect(value.decks.length).toBeLessThanOrEqual(7);
      seen.push(...value.decks.map((deck: { deckId: string }) => deck.deckId));
      cursor = value.nextCursor;
    } while (cursor !== undefined);
    expect(seen).toEqual(ids);
  });

  it("a subject denied every deck of a page learns nothing about them from nextCursor", async () => {
    const store = createMemoryDeckStore();
    const ids = await seedTitles(store, [
      ...Array.from({ length: 6 }, (_, i) => `hidden ${i}`),
      "visible",
    ]);
    const records = await Promise.all(ids.map((id) => store.head(id, storeContext())));
    const s = await open({ store, auth: { authorize: hideHidden } });
    const first = expectOk(await s.call("deck_list", { limit: 1 }));
    expect(first.decks).toEqual([]);
    const cursor = first.nextCursor as string;
    expect(cursor).toEqual(expect.any(String));

    const decode = (text: string) => {
      try {
        return atob(
          text
            .replace(/-/g, "+")
            .replace(/_/g, "/")
            .replace(/[^A-Za-z0-9+/]/g, ""),
        );
      } catch {
        return "";
      }
    };
    const views = [cursor, ...[0, 1, 2, 3].map((skip) => decode(cursor.slice(skip)))];
    for (const record of records) {
      const created = record?.meta.createdAt as string;
      const secrets = [
        record?.id as string,
        (record?.id as string).slice(2),
        created,
        created.slice(0, 19),
        String(Date.parse(created)),
      ];
      for (const view of views) for (const secret of secrets) expect(view).not.toContain(secret);
    }
    // No sequence number either: the five denied decks are numbers 1–5 of the store.
    expect(cursor).not.toMatch(/^c?\d+$/);
    expect(cursor.length).toBeGreaterThanOrEqual(16);
    // The same call again hands out another cursor; both stay usable.
    const again = expectOk(await s.call("deck_list", { limit: 1 }));
    expect(again.nextCursor).not.toBe(cursor);
    for (const c of [cursor, again.nextCursor, cursor]) {
      expect(titles(expectOk(await s.call("deck_list", { limit: 1, cursor: c })))).toEqual([
        "visible",
      ]);
    }
  });

  it("a cursor the store never issued is mcp/invalid-arguments with a diagnostic at /cursor", async () => {
    const store = createMemoryDeckStore();
    await seedTitles(store, ["A", "B"]);
    const s = await open({ store });
    const issued = expectOk(await s.call("deck_list", { limit: 1 })).nextCursor as string;
    for (const cursor of ["c1", "c2", `${issued}x`, issued.slice(1), "garbage"]) {
      const error = expectError(await s.call("deck_list", { cursor }), "mcp/invalid-arguments");
      expect(error.diagnostics).toEqual([
        {
          code: "mcp/invalid-arguments",
          severity: "error",
          path: "/cursor",
          message: expect.any(String),
          data: { reason: "unknown-cursor" },
        },
      ]);
    }
  });

  it("a cursor issued to another subject is refused like one never issued", async () => {
    const store = createMemoryDeckStore();
    await seedTitles(store, ["A", "B"]);
    const options: LilideckMcpOptions = {
      store,
      auth: {
        authenticate: ({ headers }) => ({ id: headers?.["x-user"] ?? "nobody" }),
        authorize: () => true,
      },
    };
    const alice = await open(options, { route: "http", headers: { "x-user": "alice" } });
    const bob = await open(options, { route: "http", headers: { "x-user": "bob" } });
    const cursor = expectOk(await alice.call("deck_list", { limit: 1 })).nextCursor as string;
    const refused = expectError(await bob.call("deck_list", { cursor }), "mcp/invalid-arguments");
    const never = expectError(
      await bob.call("deck_list", { cursor: "garbage" }),
      "mcp/invalid-arguments",
    );
    expect(refused).toEqual(never);
    expect(titles(expectOk(await alice.call("deck_list", { cursor })))).toEqual(["B"]);
  });

  it("under ownerPolicy (the default) a second subject sees nothing of the first one's deck", async () => {
    const store = createMemoryDeckStore();
    const options: LilideckMcpOptions = {
      store,
      auth: { authenticate: ({ headers }) => ({ id: headers?.["x-user"] ?? "nobody" }) },
    };
    const alice = await open(options, { route: "http", headers: { "x-user": "alice" } });
    const bob = await open(options, { route: "http", headers: { "x-user": "bob" } });
    const { deckId } = expectOk(await alice.call("deck_create", { title: "Alice's" }));
    expectOk(await bob.call("deck_create", { title: "Bob's" }));

    expect(titles(expectOk(await alice.call("deck_list")))).toEqual(["Alice's"]);
    expect(titles(expectOk(await bob.call("deck_list")))).toEqual(["Bob's"]);

    // A foreign deck and a missing one give the same whole answer, not only the same code.
    const missing = "d_AAAAAAAAAAAAAAAA";
    const calls: [string, (id: string) => Record<string, unknown>][] = [
      ["deck_outline", (id) => ({ deckId: id })],
      ["slide_get", (id) => ({ deckId: id, slideId: "s1" })],
      ["slide_render", (id) => ({ deckId: id, slideId: "s1" })],
      ["deck_apply", (id) => ({ deckId: id, ops: [titleSlide("Bob was here")] })],
      ["deck_export", (id) => ({ deckId: id })],
      ["asset_add", (id) => ({ deckId: id, base64: "AAAA" })],
      ["deck_delete", (id) => ({ deckId: id })],
    ];
    for (const [tool, args] of calls) {
      const foreign = expectError(await bob.call(tool, args(deckId)), "mcp/forbidden");
      const absent = expectError(await bob.call(tool, args(missing)), "mcp/forbidden");
      expect(absent, tool).toEqual(foreign);
    }
    const kept = expectOk(await alice.call("deck_outline", { deckId }));
    expect(kept).toMatchObject({ revision: 1, slideCount: 0 });
  });
});
