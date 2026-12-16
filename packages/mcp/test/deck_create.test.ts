/**
 * 14-mcp.md, `deck_create` and its criteria: the result summarizes the created slides
 * without their text, a rejected batch creates nothing, an unknown
 * template is `mcp/template-not-found`, a state-changing tool never fails because of size,
 * and diagnostics above `maxDiagnostics` come errors first.
 */
import { defaultTemplate } from "lilydeck/semantic";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import { slideSummaries } from "../src/tools/support/summary.ts";
import type { DeckChangeEvent, LilydeckMcpOptions } from "../src/types.ts";
import { semanticExampleOps } from "./support/fixtures.ts";
import {
  connect,
  expectError,
  expectOk,
  type ConnectOptions,
  type Session,
} from "./support/harness.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options?: LilydeckMcpOptions, how?: ConnectOptions): Promise<Session> {
  session = await connect(options, how);
  return session;
}

const context = { principal: { id: "anonymous" }, signal: new AbortController().signal };

describe("deck_create", () => {
  it.each([
    ["memory", {}],
    ["http, legacy era", { route: "http" }],
    ["http, modern era", { route: "http", era: "modern" }],
  ] as [string, ConnectOptions][])(
    "creates a deck from the example batch without errors or warnings (%s)",
    async (_route, how) => {
      const store = createMemoryDeckStore();
      const events: DeckChangeEvent[] = [];
      const s = await open({ store, hooks: { onDeckChange: (e) => void events.push(e) } }, how);
      const value = expectOk(
        await s.call("deck_create", { title: "Q3 results", ops: semanticExampleOps() }),
      );
      expect(value).toMatchObject({ revision: 1, template: "default", slideCount: 2 });
      expect(value.diagnostics.filter((d: { severity: string }) => d.severity !== "info")).toEqual(
        [],
      );
      expect(value.created.map((c: { slide: string }) => c.slide)).toEqual(["s1", "s2"]);

      const record = await store.get(value.deckId, context);
      expect(record?.meta).toMatchObject({
        title: "Q3 results",
        template: "default",
        owner: "anonymous",
      });
      expect(record?.deck.size).toEqual(defaultTemplate.size);
      // A short record per created slide, not the text the agent has just sent.
      expect(value.slides).toEqual(slideSummaries(record!.deck));
      expect(value.slides).toMatchObject([
        { id: "s1", index: 0, layout: "title", title: "Итоги третьего квартала" },
        { id: "s2", index: 1, layout: "title-content", title: "Главное", notes: true },
      ]);
      expect(JSON.stringify(value)).not.toContain("Выручка выросла");
      expect(JSON.stringify(value)).not.toContain("Начать с выручки");
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "created",
        deckId: value.deckId,
        revision: 1,
        tool: "deck_create",
      });
      expect(events[0]?.after).toEqual(record?.deck);
      expect(events[0]?.before).toBeUndefined();
      expect(Object.isFrozen(events[0]?.after)).toBe(true);
    },
  );

  it("creates an empty deck of the template's size, with the default template when none is named", async () => {
    const wide = { ...structuredClone(defaultTemplate), name: "wide", size: { w: 1280, h: 720 } };
    const store = createMemoryDeckStore();
    const s = await open({ store, templates: [defaultTemplate, wide], defaultTemplate: "wide" });
    const value = expectOk(await s.call("deck_create", {}));
    expect(value).toEqual({
      deckId: value.deckId,
      revision: 1,
      template: "wide",
      slideCount: 0,
      created: [],
      slides: [],
      diagnostics: [],
    });
    expect((await store.get(value.deckId, context))?.deck.size).toEqual({ w: 1280, h: 720 });
    const named = expectOk(await s.call("deck_create", { template: "default", ops: [] }));
    expect(named.template).toBe("default");
  });

  it("does not create a deck when the batch is rejected; paths count from the ops array", async () => {
    const store = createMemoryDeckStore();
    const events: unknown[] = [];
    const s = await open({ store, hooks: { onDeckChange: (e) => void events.push(e) } });
    const ops = [...semanticExampleOps(), { op: "addSlide", layout: "no-such-layout" }];
    const error = expectError(await s.call("deck_create", { ops }), "mcp/operation-failed");
    expect(error.diagnostics).toContainEqual(
      expect.objectContaining({ severity: "error", path: "/2/layout" }),
    );
    const unknownOp = expectError(
      await s.call("deck_create", { ops: [{ op: "explode" }] }),
      "mcp/operation-failed",
    );
    expect(unknownOp.diagnostics?.[0]).toMatchObject({ code: "op/invalid", path: "/0/op" });
    expect((await store.list({ limit: 10 }, context)).decks).toEqual([]);
    expect(events).toEqual([]);
  });

  it("an unknown template is mcp/template-not-found", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const error = expectError(
      await s.call("deck_create", { template: "corporate" }),
      "mcp/template-not-found",
    );
    expect(error.data).toMatchObject({ template: "corporate", available: ["default"] });
    expect((await store.list({ limit: 10 }, context)).decks).toEqual([]);
  });

  it("checks the title and the length of ops", async () => {
    const s = await open();
    expectError(await s.call("deck_create", { title: "two\nlines" }), "mcp/invalid-arguments");
    expectError(await s.call("deck_create", { title: "x".repeat(201) }), "mcp/invalid-arguments");
    expectError(await s.call("deck_create", { title: "" }), "mcp/invalid-arguments");
    const tooMany = Array.from({ length: 1001 }, () => ({ op: "addSlide", layout: "blank" }));
    const error = expectError(
      await s.call("deck_create", { ops: tooMany }),
      "mcp/invalid-arguments",
    );
    expect(error.diagnostics?.[0]?.path).toBe("/ops");
  });

  it("a batch of 1000 addSlide under a small maxResultChars succeeds with …Omitted counters", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store, limits: { maxResultChars: 2000 } });
    const ops = Array.from({ length: 1000 }, (_, i) => ({
      op: "addSlide",
      layout: "title",
      slots: { title: `Slide ${i}`, subtitle: "Subtitle" },
    }));
    const result = await s.call("deck_create", { ops });
    const value = expectOk(result);
    expect(value.slideCount).toBe(1000);
    expect(value.slidesOmitted).toBe(1000 - value.slides.length);
    expect(value.created.length + (value.createdOmitted ?? 0)).toBe(1000);
    expect(value.createdOmitted).toBeGreaterThan(0);
    const text = result.result.content[0] as { text: string };
    expect(text.text.length).toBeLessThanOrEqual(2000);
    expect((await store.get(value.deckId, context))?.deck.slides).toHaveLength(1000);
  });

  it("above maxDiagnostics keeps errors, then warnings, then infos, and counts the rest", async () => {
    const s = await open({ limits: { maxDiagnostics: 3 } });
    const mixed = [
      { op: "addSlide", layout: "title", slots: { title: "A" } },
      {
        op: "addSlide",
        layout: "title-content",
        slots: { title: "B", body: "word ".repeat(4000) },
      },
      { op: "addSlide", layout: "title", slots: { title: "C" } },
    ];
    const failed = expectError(
      await s.call("deck_create", { ops: [...mixed, { op: "bogus" }] }),
      "mcp/operation-failed",
    );
    expect(failed.diagnostics?.map((d) => [d.severity, d.path])).toEqual([
      ["error", "/3/op"],
      ["warning", "/1/slots/body"],
      ["info", "/0/slots/subtitle"],
    ]);
    expect(failed.diagnosticsOmitted).toBe(2);
    const created = expectOk(await s.call("deck_create", { ops: mixed }));
    expect(
      created.diagnostics.map((d: { severity: string; path: string }) => [d.severity, d.path]),
    ).toEqual([
      ["warning", "/1/slots/body"],
      ["info", "/0/slots/subtitle"],
      ["info", "/1/slots/body"],
    ]);
    expect(created.diagnosticsOmitted).toBe(1);
  });
});
