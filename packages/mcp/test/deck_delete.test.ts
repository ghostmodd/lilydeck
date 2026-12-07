/**
 * 14-mcp.md, `deck_delete`: the record goes with its assets, `onDeckChange` gets `before`,
 * a deck that is gone is `mcp/deck-not-found` (or `mcp/forbidden` under `ownerPolicy`,
 * which cannot tell a missing deck from a foreign one).
 */
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { DeckChangeEvent, LilideckMcpOptions } from "../src/types.ts";
import { connect, expectError, expectOk, type Session } from "./support/harness.ts";
import { imageSlide, picture, seedDeck, storeContext, titleSlide } from "./support/seed.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options?: LilideckMcpOptions): Promise<Session> {
  session = await connect(options);
  return session;
}

const context = storeContext();

describe("deck_delete", () => {
  it("deletes the deck with its assets and calls onDeckChange with before", async () => {
    const store = createMemoryDeckStore();
    const [used, unused] = [await picture(1), await picture(2)];
    const deckId = await seedDeck(store, [titleSlide("One"), imageSlide(used.ref.id)], {
      pictures: [used, unused],
    });
    const other = await seedDeck(store, [titleSlide("Other")], { pictures: [used] });
    const before = await store.get(deckId, context);
    const events: DeckChangeEvent[] = [];
    const s = await open({
      store,
      auth: { authorize: () => true },
      hooks: { onDeckChange: (event) => void events.push(event) },
    });

    expect(expectOk(await s.call("deck_delete", { deckId }))).toEqual({ deckId, deleted: true });
    expect(await store.get(deckId, context)).toBeUndefined();
    expect(await store.head(deckId, context)).toBeUndefined();
    expect(await store.listAssets(deckId, context)).toEqual([]);
    expect(await store.getAsset(deckId, used.ref.id, context)).toBeUndefined();
    expect(await store.getAsset(deckId, unused.ref.id, context)).toBeUndefined();
    // Another deck with the same picture keeps it.
    expect(await store.getAsset(other, used.ref.id, context)).toEqual(used.bytes);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "deleted", deckId, revision: 1, tool: "deck_delete" });
    expect(events[0]?.before).toEqual(before?.deck);
    expect(events[0]?.after).toBeUndefined();
    expect(Object.isFrozen(events[0]?.before)).toBe(true);

    expectError(await s.call("deck_delete", { deckId }), "mcp/deck-not-found");
    expectError(await s.call("deck_outline", { deckId }), "mcp/deck-not-found");
    expect(events).toHaveLength(1);
  });

  it("reports the last revision of a changed deck", async () => {
    const store = createMemoryDeckStore();
    const events: DeckChangeEvent[] = [];
    const s = await open({ store, hooks: { onDeckChange: (event) => void events.push(event) } });
    const { deckId } = expectOk(await s.call("deck_create", {}));
    expectOk(await s.call("deck_apply", { deckId, ops: [titleSlide("One")] }));
    expectOk(await s.call("deck_delete", { deckId }));
    expect(events.map((e) => [e.type, e.revision])).toEqual([
      ["created", 1],
      ["updated", 2],
      ["deleted", 2],
    ]);
    expect(events[2]?.before).toEqual(events[1]?.after);
  });

  it("under ownerPolicy a deck that is gone is mcp/forbidden, like a foreign one", async () => {
    const s = await open();
    const { deckId } = expectOk(await s.call("deck_create", {}));
    expectOk(await s.call("deck_delete", { deckId }));
    expectError(await s.call("deck_delete", { deckId }), "mcp/forbidden");
  });
});
