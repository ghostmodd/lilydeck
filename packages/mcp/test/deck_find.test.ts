/**
 * 14-mcp.md, `deck_find`: one match per place of the deck that holds the text — slots,
 * shapes, table cells, chart strings, alt text and notes — ignoring case, markup and the
 * kind of whitespace; `path` names the place in the deck; pages under `maxResultChars`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import { CHART_EXAMPLE } from "../src/tools/deck_apply.ts";
import type { LilideckMcpOptions } from "../src/types.ts";
import { semanticExampleOps } from "./support/fixtures.ts";
import { connect, expectError, expectOk, type Session } from "./support/harness.ts";
import { picture, seedDeck, storeContext, titleSlide } from "./support/seed.ts";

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

interface Match {
  slide: string;
  index: number;
  element?: string;
  slot?: string;
  path: string;
  snippet: string;
}

/** The value a JSON Pointer names in a document. */
function at(document: unknown, path: string): unknown {
  return path
    .split("/")
    .slice(1)
    .reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], document);
}

const cell = (text: string) => ({
  text: { paragraphs: [{ runs: [{ text, font: "Arial", size: 14, color: "#1F2933" }] }] },
});

/** Four slides that state "Lisbon" in a title, a list, notes, a table, a chart and an alt text. */
async function lisbonDeck() {
  const store = createMemoryDeckStore();
  const pic = await picture(1);
  const chart = JSON.parse(CHART_EXAMPLE) as { element: Record<string, unknown> };
  const deckId = await seedDeck(
    store,
    [
      titleSlide("Offsite in Lisbon"),
      {
        op: "addSlide",
        layout: "title-content",
        slots: {
          title: "Costs",
          body: ["Flights to **Lis**bon cost $400", "Hotel: three nights", "Porto is cheaper"],
        },
        notes: "Say why LISBON\nwon the vote.",
      },
      {
        op: "addSlide",
        layout: "image-text",
        slots: { title: "The venue", image: { asset: pic.ref.id, alt: "A street in Lisbon" } },
      },
      titleSlide("Numbers"),
    ],
    { pictures: [pic] },
  );
  const s = await open({ store });
  expectOk(
    await s.call("deck_apply", {
      deckId,
      ops: [
        {
          op: "addElement",
          slide: "s4",
          element: {
            type: "table",
            x: 48,
            y: 140,
            w: 400,
            h: 80,
            columns: [200, 200],
            rows: [
              { height: 40, cells: [cell("City"), cell("Cost")] },
              { height: 40, cells: [cell("Lisbon"), cell("$2,000")] },
            ],
          },
        },
        {
          op: "addElement",
          slide: "s4",
          element: {
            ...chart.element,
            x: 480,
            y: 140,
            w: 400,
            h: 300,
            title: "Lisbon and Porto",
            categories: ["Lisbon", "Porto", "Madrid"],
          },
        },
      ],
    }),
  );
  const deck = (await store.get(deckId, context))!.deck;
  return { s, store, deckId, deck, pic };
}

describe("deck_find", () => {
  it("finds a text in slots, notes, alt text, table cells and chart strings, one match per place", async () => {
    const { s, deckId, deck } = await lisbonDeck();
    const value = expectOk(await s.call("deck_find", { deckId, query: "lisbon" }));
    expect(value).toMatchObject({ deckId, revision: 2, total: 7 });
    expect(value.nextOffset).toBeUndefined();
    const matches = value.matches as Match[];
    expect(matches.map((match) => [match.slide, match.index, match.slot, match.snippet])).toEqual([
      ["s1", 0, "title", "Offsite in Lisbon"],
      // Markup inside the word does not hide it.
      ["s2", 1, "body", "Flights to Lisbon cost $400 Hotel: three nights Porto is…"],
      ["s2", 1, undefined, "Say why LISBON won the vote."],
      ["s3", 2, "image", "A street in Lisbon"],
      ["s4", 3, undefined, "Lisbon"],
      ["s4", 3, undefined, "Lisbon and Porto"],
      ["s4", 3, undefined, "Lisbon"],
    ]);
    // Notes have no element; every other match names one, and its path names the place.
    expect(matches[2]).toEqual({
      slide: "s2",
      index: 1,
      path: "/slides/1/notes",
      snippet: "Say why LISBON won the vote.",
    });
    for (const match of matches.filter((candidate) => candidate.element !== undefined)) {
      expect(match.path.startsWith(`/slides/${match.index}/elements/`), match.path).toBe(true);
      const element = at(deck, match.path.split("/").slice(0, 5).join("/")) as { id: string };
      expect(element.id).toBe(match.element);
    }
    expect(matches.slice(4).map((match) => match.path.split("/").slice(5).join("/"))).toEqual([
      "rows/1/cells/0/text",
      "title",
      "categories/0",
    ]);
    expect(at(deck, matches[6]!.path)).toBe("Lisbon");
  });

  it("ignores case and the kind of whitespace, and treats the query as text, not a pattern", async () => {
    const { s, deckId } = await lisbonDeck();
    const find = async (query: string) =>
      (expectOk(await s.call("deck_find", { deckId, query })).matches as Match[]).map(
        (match) => match.path,
      );
    // The notes hold "LISBON\nwon": a line break matches a space.
    expect(await find("  lisbon   WON ")).toEqual(["/slides/1/notes"]);
    expect(await find("$400")).toEqual(["/slides/1/elements/1/text"]);
    expect(await find("$2,000")).toHaveLength(1);
    expect(await find(".*")).toEqual([]);
    expect(await find("Hotel: three")).toEqual(["/slides/1/elements/1/text"]);
    // Enum values and ids of the deck are not text.
    expect(await find("bar")).toEqual([]);
    expect(await find("rect")).toEqual([]);
  });

  it("matches Cyrillic without regard to case and through bold markup", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(store, semanticExampleOps());
    const s = await open({ store });
    // The slot value is "Выручка выросла на **18%**".
    const value = expectOk(await s.call("deck_find", { deckId, query: "ВЫРОСЛА НА 18%" }));
    expect(value.matches).toMatchObject([
      { slide: "s2", index: 1, slot: "body", path: "/slides/1/elements/1/text" },
    ]);
    expect(value.matches[0].snippet).toContain("Выручка выросла на 18%");
    expect(value.matches[0].snippet).not.toContain("*");
  });

  it("cuts the snippet around the first occurrence", async () => {
    const store = createMemoryDeckStore();
    const long = `${"before ".repeat(20)}NEEDLE ${"after ".repeat(20)}`;
    const deckId = await seedDeck(store, [
      { op: "addSlide", layout: "title-content", slots: { title: "T", body: long } },
    ]);
    const s = await open({ store });
    const { matches } = expectOk(await s.call("deck_find", { deckId, query: "needle" }));
    expect(matches).toHaveLength(1);
    const snippet = matches[0].snippet as string;
    expect(snippet).toMatch(/^….*before NEEDLE after.*…$/);
    expect(snippet.length).toBeLessThanOrEqual(6 + 40 + 40 + 2);
  });

  it("returns no matches for a text the deck does not have", async () => {
    const { s, deckId } = await lisbonDeck();
    const value = expectOk(await s.call("deck_find", { deckId, query: "Berlin" }));
    expect(value).toEqual({ deckId, revision: 2, total: 0, matches: [] });
  });

  it("pages by limit and under maxResultChars; total counts every place", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(
      store,
      Array.from({ length: 30 }, (_, i) => titleSlide(`Lisbon, part ${i}`)),
    );
    let s = await open({ store });
    const first = expectOk(await s.call("deck_find", { deckId, query: "Lisbon" }));
    expect(first.total).toBe(30);
    expect(first.matches).toHaveLength(20);
    expect(first.nextOffset).toBe(20);
    const rest = expectOk(await s.call("deck_find", { deckId, query: "Lisbon", offset: 20 }));
    expect(rest.matches.map((match: Match) => match.slide)).toEqual(
      Array.from({ length: 10 }, (_, i) => `s${i + 21}`),
    );
    expect(rest.nextOffset).toBeUndefined();
    const two = expectOk(await s.call("deck_find", { deckId, query: "Lisbon", limit: 2 }));
    expect(two.matches).toHaveLength(2);
    expect(two.nextOffset).toBe(2);
    await s.close();

    s = await open({ store, limits: { maxResultChars: 1000 } });
    const seen: string[] = [];
    let offset: number | undefined = 0;
    while (offset !== undefined) {
      const result = await s.call("deck_find", { deckId, query: "Lisbon", offset, limit: 100 });
      const page = expectOk(result);
      expect((result.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(1000);
      seen.push(...(page.matches as Match[]).map((match) => match.slide));
      offset = page.nextOffset;
    }
    expect(seen).toEqual(Array.from({ length: 30 }, (_, i) => `s${i + 1}`));
  });

  it("a query of whitespace only or longer than 200 characters is mcp/invalid-arguments", async () => {
    const { s, deckId } = await lisbonDeck();
    for (const query of ["", "   ", "x".repeat(201)]) {
      const error = expectError(
        await s.call("deck_find", { deckId, query }),
        "mcp/invalid-arguments",
      );
      expect(error.diagnostics?.[0]?.path).toBe("/query");
    }
  });

  it("an unknown deck is mcp/forbidden under ownerPolicy and mcp/deck-not-found when allowed", async () => {
    let s = await open();
    expectError(await s.call("deck_find", { deckId: "d_unknown", query: "x" }), "mcp/forbidden");
    await s.close();
    s = await open({ auth: { authorize: () => true } });
    expectError(
      await s.call("deck_find", { deckId: "d_unknown", query: "x" }),
      "mcp/deck-not-found",
    );
  });
});
