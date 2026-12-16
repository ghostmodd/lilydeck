/**
 * 14-mcp.md, `deck_outline`: pages under `maxResultChars`, every slide exactly once,
 * `assets` only of the page, an oversized slide as `{ id, omitted: true }`; `slideIds`
 * narrows the read to the named slides and `notes: false` leaves speaker notes out.
 */
import { admitAsset, createDeck, type AssetMeta, type Deck } from "lilydeck";
import { apply, defaultTemplate } from "lilydeck/semantic";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { DeckStore, LilydeckMcpOptions, StoredAsset } from "../src/types.ts";
import { makePng } from "./support/fixtures.ts";
import { connect, expectError, expectOk, type Session } from "./support/harness.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options?: LilydeckMcpOptions): Promise<Session> {
  session = await connect(options);
  return session;
}

const context = { principal: { id: "anonymous" }, signal: new AbortController().signal };

/** A deck built with the core and stored directly, with its pictures. */
async function seed(
  store: DeckStore,
  ops: unknown[],
  pictures: StoredAsset[] = [],
): Promise<string> {
  const assets: Record<string, AssetMeta> = Object.fromEntries(
    pictures.map((p) => [p.ref.id, p.ref.meta]),
  );
  const applied = apply(createDeck(), ops as never, { template: defaultTemplate, assets });
  if (!applied.ok) throw new Error(JSON.stringify(applied.diagnostics));
  const record = await store.create(
    {
      deck: applied.value.deck as Deck,
      title: "Seeded",
      template: "default",
      owner: "anonymous",
      assets: pictures,
    },
    context,
  );
  return record.id;
}

async function picture(seed: number): Promise<StoredAsset> {
  const admitted = await admitAsset(makePng(4 + seed, 3, [seed * 40, 10, 10]));
  if (!admitted.ok) throw new Error("gate");
  return { ref: admitted.value.ref, bytes: admitted.value.bytes };
}

const textSlide = (i: number) => ({
  op: "addSlide",
  layout: "title-content",
  slots: { title: `Slide ${i}`, body: ["First point of the slide", "Second point", `Number ${i}`] },
});

describe("deck_outline", () => {
  it("pages under maxResultChars and gives every slide exactly once", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seed(
      store,
      Array.from({ length: 40 }, (_, i) => textSlide(i)),
    );
    const s = await open({ store, limits: { maxResultChars: 3000 } });
    const seen: string[] = [];
    let offset: number | undefined = 0;
    let pages = 0;
    while (offset !== undefined) {
      const result = await s.call("deck_outline", { deckId, offset });
      const page = expectOk(result);
      expect((result.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(3000);
      expect(page).toMatchObject({
        deckId,
        revision: 1,
        title: "Seeded",
        template: "default",
        slideCount: 40,
      });
      expect(page.size).toEqual({ w: 960, h: 540 });
      expect(page.slides.length).toBeGreaterThan(0);
      seen.push(...page.slides.map((slide: { id: string }) => slide.id));
      offset = page.nextOffset;
      pages++;
    }
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => `s${i + 1}`));
  });

  it("respects limit and returns an empty page past the end", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seed(
      store,
      Array.from({ length: 5 }, (_, i) => textSlide(i)),
    );
    const s = await open({ store });
    const page = expectOk(await s.call("deck_outline", { deckId, offset: 1, limit: 2 }));
    expect(page.slides.map((slide: { id: string }) => slide.id)).toEqual(["s2", "s3"]);
    expect(page.nextOffset).toBe(3);
    const last = expectOk(await s.call("deck_outline", { deckId, offset: 3 }));
    expect(last.nextOffset).toBeUndefined();
    const past = expectOk(await s.call("deck_outline", { deckId, offset: 99 }));
    expect(past).toMatchObject({ slides: [], assets: {}, slideCount: 5 });
    expect(past.nextOffset).toBeUndefined();
  });

  it("lists only the assets of the page's slides", async () => {
    const store = createMemoryDeckStore();
    const [a, b] = [await picture(1), await picture(2)];
    const imageSlide = (asset: string) => ({
      op: "addSlide",
      layout: "image-text",
      slots: { title: "Picture", image: { asset, alt: "A picture" } },
    });
    const deckId = await seed(
      store,
      [imageSlide(a.ref.id), textSlide(1), imageSlide(b.ref.id)],
      [a, b],
    );
    const s = await open({ store });
    const pages = [];
    for (let offset = 0; offset < 3; offset++) {
      pages.push(expectOk(await s.call("deck_outline", { deckId, offset, limit: 1 })).assets);
    }
    expect(pages.map((assets) => Object.keys(assets))).toEqual([[a.ref.id], [], [b.ref.id]]);
    expect(pages[0][a.ref.id]).toEqual({ type: "image/png", width: 5, height: 3 });
    const all = expectOk(await s.call("deck_outline", { deckId }));
    expect(Object.keys(all.assets).sort()).toEqual([a.ref.id, b.ref.id].sort());
  });

  it("replaces a slide that does not fit even alone with { id, omitted: true }", async () => {
    const store = createMemoryDeckStore();
    const big = { ...textSlide(2), notes: "n".repeat(5000) };
    const deckId = await seed(store, [textSlide(1), big, textSlide(3)]);
    const s = await open({ store, limits: { maxResultChars: 2000 } });
    const first = expectOk(await s.call("deck_outline", { deckId }));
    expect(first.slides.map((slide: { id: string }) => slide.id)).toEqual(["s1"]);
    expect(first.nextOffset).toBe(1);
    const second = expectOk(await s.call("deck_outline", { deckId, offset: 1 }));
    expect(second.slides[0]).toEqual({ id: "s2", omitted: true });
    expect(second.slides.map((slide: { id: string }) => slide.id)).toEqual(["s2", "s3"]);
    expect(second.nextOffset).toBeUndefined();
  });

  it("reads only the slides named in slideIds, in deck order, with the assets of those slides", async () => {
    const store = createMemoryDeckStore();
    const [a, b] = [await picture(1), await picture(2)];
    const imageSlide = (asset: string) => ({
      op: "addSlide",
      layout: "image-text",
      slots: { title: "Picture", image: { asset, alt: "A picture" } },
    });
    const deckId = await seed(
      store,
      [textSlide(1), imageSlide(a.ref.id), textSlide(3), imageSlide(b.ref.id), textSlide(5)],
      [a, b],
    );
    const s = await open({ store });
    const all = expectOk(await s.call("deck_outline", { deckId }));
    const page = expectOk(await s.call("deck_outline", { deckId, slideIds: ["s4", "s1", "s4"] }));
    expect(page.slides).toEqual([all.slides[0], all.slides[3]]);
    expect(page).toMatchObject({ deckId, revision: 1, slideCount: 5 });
    expect(Object.keys(page.assets)).toEqual([b.ref.id]);
    expect(page.nextOffset).toBeUndefined();
  });

  it("counts offset and limit inside the slides named in slideIds", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seed(
      store,
      Array.from({ length: 10 }, (_, i) => textSlide(i)),
    );
    let s = await open({ store });
    const slideIds = ["s2", "s4", "s6", "s8"];
    const ids = (page: Record<string, unknown>) =>
      (page.slides as { id: string }[]).map((slide) => slide.id);
    const first = expectOk(await s.call("deck_outline", { deckId, slideIds, limit: 3 }));
    expect(ids(first)).toEqual(["s2", "s4", "s6"]);
    expect(first.nextOffset).toBe(3);
    const rest = expectOk(await s.call("deck_outline", { deckId, slideIds, limit: 3, offset: 3 }));
    expect(ids(rest)).toEqual(["s8"]);
    expect(rest.nextOffset).toBeUndefined();
    const past = expectOk(await s.call("deck_outline", { deckId, slideIds, offset: 4 }));
    expect(past).toMatchObject({ slides: [], assets: {}, slideCount: 10 });
    await s.close();

    // Under a small maxResultChars the selection is paged like the whole deck.
    s = await open({ store, limits: { maxResultChars: 600 } });
    const seen: string[] = [];
    let offset: number | undefined = 0;
    let pages = 0;
    while (offset !== undefined) {
      const page = expectOk(await s.call("deck_outline", { deckId, slideIds, offset }));
      seen.push(...ids(page));
      offset = page.nextOffset;
      pages++;
    }
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(slideIds);
  });

  it("a slide id the deck does not have is mcp/slide-not-found", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seed(store, [textSlide(1)]);
    const s = await open({ store });
    const error = expectError(
      await s.call("deck_outline", { deckId, slideIds: ["s1", "s99"] }),
      "mcp/slide-not-found",
    );
    expect(error.data).toEqual({ slideId: "s99" });
    expectError(await s.call("deck_outline", { deckId, slideIds: [] }), "mcp/invalid-arguments");
  });

  it("notes: false leaves speaker notes out and nothing else", async () => {
    const store = createMemoryDeckStore();
    const noted = { ...textSlide(1), notes: "Say this aloud." };
    const deckId = await seed(store, [noted, textSlide(2)]);
    const s = await open({ store });
    const full = expectOk(await s.call("deck_outline", { deckId }));
    expect(full.slides[0].notes).toBe("Say this aloud.");
    for (const args of [{ notes: false }, { notes: false, slideIds: ["s1", "s2"] }]) {
      const bare = expectOk(await s.call("deck_outline", { deckId, ...args }));
      const { notes: _notes, ...first } = full.slides[0];
      expect(bare.slides).toEqual([first, full.slides[1]]);
    }
    expect(expectOk(await s.call("deck_outline", { deckId, notes: true })).slides).toEqual(
      full.slides,
    );
  });

  it("an unknown deck is mcp/forbidden under ownerPolicy and mcp/deck-not-found when allowed", async () => {
    let s = await open();
    expectError(await s.call("deck_outline", { deckId: "d_unknown" }), "mcp/forbidden");
    await s.close();
    s = await open({ auth: { authorize: () => true } });
    expectError(await s.call("deck_outline", { deckId: "d_unknown" }), "mcp/deck-not-found");
  });
});
