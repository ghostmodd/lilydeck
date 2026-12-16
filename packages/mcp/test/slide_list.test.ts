/**
 * 14-mcp.md, `slide_list` and "Сводка слайда": one short record per slide, several times
 * shorter than the outline, with the title, the element counts, the notes flag and the
 * length of the slide's outline; pages under `maxResultChars`.
 */
import { outline } from "lilydeck";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import { TITLE_LENGTH } from "../src/tools/support/summary.ts";
import type { LilydeckMcpOptions } from "../src/types.ts";
import { connect, expectError, expectOk, type Session } from "./support/harness.ts";
import { imageSlide, picture, seedDeck, storeContext, titleSlide } from "./support/seed.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options?: LilydeckMcpOptions): Promise<Session> {
  session = await connect(options);
  return session;
}

const context = storeContext();

/** A slide of the usual weight: a title, five points of a line each, and speaker notes. */
const textSlide = (i: number) => ({
  op: "addSlide",
  layout: "title-content",
  slots: {
    title: `Revenue grew faster than the plan, part ${i}`,
    body: Array.from(
      { length: 5 },
      (_, point) =>
        `First point ${point}: segment revenue grew ${10 + i + point}% on new regional clients`,
    ),
  },
  notes:
    "Explain where the numbers come from, what the model assumes, and what happens if the " +
    "churn forecast does not hold. The details are in the appendix of the report.",
});

describe("slide_list", () => {
  it("gives one record per slide: id, index, layout, title, element counts, notes, chars", async () => {
    const store = createMemoryDeckStore();
    const pic = await picture(1);
    const deckId = await seedDeck(
      store,
      [
        titleSlide("Third quarter **results**"),
        imageSlide(pic.ref.id),
        { ...textSlide(3), notes: "Start with revenue." },
        { op: "addSlide", layout: "blank" },
      ],
      { pictures: [pic], title: "Q3" },
    );
    const deck = (await store.get(deckId, context))!.deck;
    const lengths = outline(deck).slides.map((slide) => JSON.stringify(slide).length);
    const counts = deck.slides.map((slide) => {
      const count: Record<string, number> = {};
      for (const element of slide.elements) count[element.type] = (count[element.type] ?? 0) + 1;
      return count;
    });
    const s = await open({ store });
    const value = expectOk(await s.call("slide_list", { deckId }));
    expect(value).toEqual({
      deckId,
      revision: 1,
      title: "Q3",
      template: "default",
      slideCount: 4,
      slides: [
        // The title is plain text: markup is dropped.
        {
          id: "s1",
          index: 0,
          layout: "title",
          title: "Third quarter results",
          elements: counts[0],
          chars: lengths[0],
        },
        {
          id: "s2",
          index: 1,
          layout: "image-text",
          title: "Picture",
          elements: counts[1],
          chars: lengths[1],
        },
        {
          id: "s3",
          index: 2,
          layout: "title-content",
          title: "Revenue grew faster than the plan, part 3",
          elements: counts[2],
          notes: true,
          chars: lengths[2],
        },
        { id: "s4", index: 3, layout: "blank", chars: lengths[3] },
      ],
    });
    expect(value.slides[1].elements.image).toBe(1);
    expect(deck.slides[3]?.elements).toEqual([]);
  });

  it("is several times shorter than the outline of the same deck", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(
      store,
      Array.from({ length: 40 }, (_, i) => textSlide(i)),
    );
    const s = await open({ store });
    const listed = await s.call("slide_list", { deckId });
    const list = expectOk(listed);
    expect(list.slides).toHaveLength(40);
    expect(list.nextOffset).toBeUndefined();
    const outlined = await s.call("deck_outline", { deckId });
    expect(expectOk(outlined).slides).toHaveLength(40);
    const length = (outcome: typeof listed) =>
      (outcome.result.content[0] as { text: string }).text.length;
    expect(length(listed) * 3).toBeLessThan(length(outlined));
    // The text of the slides is not in the list.
    expect(JSON.stringify(list)).not.toContain("First point");
    expect(JSON.stringify(list)).not.toContain("Explain where");
  });

  it("takes the title from the element with the title role, else from the first text, on one line of 120 characters", async () => {
    const store = createMemoryDeckStore();
    const long = "A very long title ".repeat(20);
    const deckId = await seedDeck(store, [
      { op: "addSlide", layout: "quote", slots: { quote: "Make it\nsimple", author: "Someone" } },
      titleSlide(long),
    ]);
    const s = await open({ store });
    const { slides } = expectOk(await s.call("slide_list", { deckId }));
    expect(slides[0].title).toBe("Make it simple");
    expect(Array.from(slides[1].title as string)).toHaveLength(TITLE_LENGTH);
    expect(slides[1].title).toMatch(/^A very long title A very long title .*…$/);
  });

  it("pages under maxResultChars and by limit, and gives every slide exactly once", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(
      store,
      Array.from({ length: 40 }, (_, i) => textSlide(i)),
    );
    const s = await open({ store, limits: { maxResultChars: 1500 } });
    const seen: string[] = [];
    let offset: number | undefined = 0;
    let pages = 0;
    while (offset !== undefined) {
      const result = await s.call("slide_list", { deckId, offset });
      const page = expectOk(result);
      expect((result.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(1500);
      expect(page.slides.map((slide: { index: number }) => slide.index)[0]).toBe(offset);
      seen.push(...page.slides.map((slide: { id: string }) => slide.id));
      offset = page.nextOffset;
      pages++;
    }
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => `s${i + 1}`));

    const two = expectOk(await s.call("slide_list", { deckId, offset: 38, limit: 1 }));
    expect(two.slides.map((slide: { id: string }) => slide.id)).toEqual(["s39"]);
    expect(two.nextOffset).toBe(39);
    const past = expectOk(await s.call("slide_list", { deckId, offset: 99 }));
    expect(past).toMatchObject({ slides: [], slideCount: 40 });
    expect(past.nextOffset).toBeUndefined();
  });

  it("is mcp/limit-exceeded when not even one record fits", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(store, [
      titleSlide("A title that is long enough not to fit in the smallest result"),
    ]);
    const s = await open({ store, limits: { maxResultChars: 200 } });
    const error = expectError(await s.call("slide_list", { deckId }), "mcp/limit-exceeded");
    expect(error.data).toEqual({ limit: "maxResultChars" });
  });

  it("an unknown deck is mcp/forbidden under ownerPolicy and mcp/deck-not-found when allowed", async () => {
    let s = await open();
    expectError(await s.call("slide_list", { deckId: "d_unknown" }), "mcp/forbidden");
    await s.close();
    s = await open({ auth: { authorize: () => true } });
    expectError(await s.call("slide_list", { deckId: "d_unknown" }), "mcp/deck-not-found");
  });
});
