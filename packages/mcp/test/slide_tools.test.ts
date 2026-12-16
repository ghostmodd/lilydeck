/**
 * 14-mcp.md, `slide_get` and `slide_render`: an unknown slide is `mcp/slide-not-found`;
 * `slide_get` returns the canonical slide and its index, with `elementIds` only the named
 * elements (an unknown one is `mcp/element-not-found`); `slide_render` returns the string
 * of `renderSlide` as the only text block, with picture addresses from the host's
 * `assetUrl`, whose exception or non-string answer is `mcp/internal`.
 */
import { renderSlide } from "lilideck/render";
import { afterEach, describe, expect, it } from "vitest";
import { ToolError } from "../src/errors.ts";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { CallContext, ErrorEvent, LilideckMcpOptions } from "../src/types.ts";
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

/** A deck of a title slide and a picture slide (`s2`), with the picture in the store. */
async function pictureDeck() {
  const store = createMemoryDeckStore();
  const pic = await picture(1);
  const deckId = await seedDeck(store, [titleSlide("One"), imageSlide(pic.ref.id)], {
    pictures: [pic],
  });
  const deck = (await store.get(deckId, context))!.deck;
  return { store, pic, deckId, deck };
}

const text = (value: Record<string, unknown>) => value.text as string;

describe("slide_get", () => {
  it("returns the canonical slide and its index", async () => {
    const { store, deckId, deck } = await pictureDeck();
    const s = await open({ store });
    const value = expectOk(await s.call("slide_get", { deckId, slideId: "s2" }));
    expect(value).toEqual({
      deckId,
      revision: 1,
      index: 1,
      slide: JSON.parse(JSON.stringify(deck.slides[1])),
    });
  });

  it("an unknown slide is mcp/slide-not-found", async () => {
    const { store, deckId } = await pictureDeck();
    const s = await open({ store });
    const error = expectError(
      await s.call("slide_get", { deckId, slideId: "s99" }),
      "mcp/slide-not-found",
    );
    expect(error.data).toEqual({ slideId: "s99" });
  });
});

describe("slide_get with elementIds", () => {
  it("returns only the named elements, in z-order, and counts the rest", async () => {
    const { store, deckId, deck } = await pictureDeck();
    const s = await open({ store });
    const slide = JSON.parse(JSON.stringify(deck.slides[1])) as {
      elements: { id: string; type: string }[];
    };
    expect(slide.elements.length).toBeGreaterThan(1);
    const image = slide.elements.find((element) => element.type === "image")!;
    const value = expectOk(
      await s.call("slide_get", { deckId, slideId: "s2", elementIds: [image.id] }),
    );
    expect(value).toEqual({
      deckId,
      revision: 1,
      index: 1,
      slide: { ...slide, elements: [image] },
      elementsOmitted: slide.elements.length - 1,
    });
    // Every element named, in any order: the whole slide, nothing omitted.
    const everything = expectOk(
      await s.call("slide_get", {
        deckId,
        slideId: "s2",
        elementIds: slide.elements.map((element) => element.id).reverse(),
      }),
    );
    expect(everything).toEqual({ deckId, revision: 1, index: 1, slide });
  });

  it("an element the slide does not have is mcp/element-not-found", async () => {
    const { store, deckId, deck } = await pictureDeck();
    const s = await open({ store });
    const other = deck.slides[0]!.elements[0]!.id;
    for (const elementId of ["e999", other]) {
      const error = expectError(
        await s.call("slide_get", { deckId, slideId: "s2", elementIds: [elementId] }),
        "mcp/element-not-found",
      );
      expect(error.data).toEqual({ elementId });
    }
    expectError(
      await s.call("slide_get", { deckId, slideId: "s2", elementIds: [] }),
      "mcp/invalid-arguments",
    );
    expectError(
      await s.call("slide_get", { deckId, slideId: "s99", elementIds: ["e1"] }),
      "mcp/slide-not-found",
    );
  });
});

describe("slide_render", () => {
  it("returns the renderSlide string as the only text block; pictures are placeholders without assetUrl", async () => {
    const { store, deckId, deck } = await pictureDeck();
    const s = await open({ store });
    for (const slideId of ["s1", "s2"]) {
      const outcome = await s.call("slide_render", { deckId, slideId });
      const value = expectOk(outcome);
      expect(outcome.result.content).toHaveLength(1);
      expect(outcome.result.structuredContent).toBeUndefined();
      expect(text(value)).toBe(renderSlide(deck, slideId));
    }
  });

  it("an unknown slide is mcp/slide-not-found", async () => {
    const { store, deckId } = await pictureDeck();
    const s = await open({ store });
    expectError(await s.call("slide_render", { deckId, slideId: "s99" }), "mcp/slide-not-found");
  });

  it("takes picture addresses from the host's assetUrl", async () => {
    const { store, pic, deckId, deck } = await pictureDeck();
    const calls: { asset: unknown; context: CallContext }[] = [];
    const url = (id: string) => `https://cdn.example.com/decks/${deckId}/${id}.png`;
    const s = await open({
      store,
      assetUrl: (asset, callContext) => {
        calls.push({ asset, context: callContext });
        return url(asset.id);
      },
    });
    const value = expectOk(await s.call("slide_render", { deckId, slideId: "s2" }));
    expect(text(value)).toContain(url(pic.ref.id));
    expect(text(value)).toBe(renderSlide(deck, "s2", { assetUrl: (id) => url(id) }));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.asset).toEqual({ deckId, id: pic.ref.id, meta: pic.ref.meta });
    expect(calls[0]?.context.principal).toEqual({ id: "anonymous" });
    expect(calls[0]?.context.transport).toBe("memory");
  });

  it("an assetUrl answer of undefined draws the placeholder", async () => {
    const { store, deckId, deck } = await pictureDeck();
    const s = await open({ store, assetUrl: () => undefined });
    const value = expectOk(await s.call("slide_render", { deckId, slideId: "s2" }));
    expect(text(value)).toBe(renderSlide(deck, "s2"));
  });

  it("an exception or a non-string answer of assetUrl is mcp/internal without the exception text", async () => {
    const { store, deckId } = await pictureDeck();
    const errors: ErrorEvent[] = [];
    const secret = new Error("secret /srv/keys");
    for (const assetUrl of [
      () => {
        throw secret;
      },
      () => 42 as unknown as string,
    ]) {
      const s = await open({ store, assetUrl, hooks: { onError: (e) => void errors.push(e) } });
      const error = expectError(
        await s.call("slide_render", { deckId, slideId: "s2" }),
        "mcp/internal",
      );
      expect(JSON.stringify(error)).not.toContain("secret");
      expect(error.errorId).toEqual(expect.any(String));
      expect(errors.at(-1)?.errorId).toBe(error.errorId);
      await s.close();
      session = undefined;
    }
    expect(errors[0]?.error).toBe(secret);
  });

  it("a ToolError from assetUrl reaches the agent with its code", async () => {
    const { store, deckId } = await pictureDeck();
    const s = await open({
      store,
      assetUrl: () => {
        throw new ToolError("host/cdn-down", "The picture service is down.");
      },
    });
    const error = expectError(
      await s.call("slide_render", { deckId, slideId: "s2" }),
      "host/cdn-down",
    );
    expect(error.message).toBe("The picture service is down.");
  });

  it("an async assetUrl is asked once per picture of the slide, and its addresses are used", async () => {
    const store = createMemoryDeckStore();
    const [one, two] = [await picture(1), await picture(2)];
    const deckId = await seedDeck(
      store,
      [imageSlide(one.ref.id), imageSlide(two.ref.id), titleSlide("End")],
      { pictures: [one, two] },
    );
    const deck = (await store.get(deckId, context))!.deck;
    const asked: string[] = [];
    const url = (id: string) => `https://cdn.example.com/${id}.png`;
    const s = await open({
      store,
      assetUrl: async (asset) => {
        asked.push(asset.id);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return url(asset.id);
      },
    });
    const value = expectOk(await s.call("slide_render", { deckId, slideId: "s2" }));
    expect(text(value)).toBe(renderSlide(deck, "s2", { assetUrl: (id) => url(id) }));
    expect(text(value)).toContain(url(two.ref.id));
    expect(asked).toEqual([two.ref.id]);
    await s.close();
    const rejected = await open({
      store,
      assetUrl: async () => 42 as unknown as string,
    });
    expectError(await rejected.call("slide_render", { deckId, slideId: "s1" }), "mcp/internal");
  });

  it("a slide without pictures does not call assetUrl", async () => {
    const { store, deckId } = await pictureDeck();
    let calls = 0;
    const s = await open({ store, assetUrl: () => (calls++, undefined) });
    expectOk(await s.call("slide_render", { deckId, slideId: "s1" }));
    expect(calls).toBe(0);
  });
});
