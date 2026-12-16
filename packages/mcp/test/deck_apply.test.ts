/**
 * 14-mcp.md, `deck_apply` and its criteria: the core judges the operations (paths from the
 * `ops` array), `expectedRevision` is compared before `apply`, a store conflict is
 * `mcp/revision-conflict`, a batch that changes nothing is not written, concurrent batches
 * are serialized under the deck lock, the result never fails because of size, and the
 * template of the deck decides what semantic operations can do.
 */
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { ToolDefinition } from "../src/tools/contract.ts";
import { deckApply } from "../src/tools/deck_apply.ts";
import { slideSummaries } from "../src/tools/support/summary.ts";
import type { DeckChangeEvent, DeckStore, LilydeckMcpOptions } from "../src/types.ts";
import { semanticExampleOps } from "./support/fixtures.ts";
import {
  connect,
  expectError,
  expectOk,
  type ConnectOptions,
  type Session,
} from "./support/harness.ts";
import { imageSlide, picture, seedDeck, storeContext, titleSlide } from "./support/seed.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options?: LilydeckMcpOptions, how?: ConnectOptions): Promise<Session> {
  session = await connect(options, how);
  return session;
}

const context = storeContext();

/** A memory store, a deck of three title slides in it, and the change events. */
async function setup(options: LilydeckMcpOptions = {}, store: DeckStore = createMemoryDeckStore()) {
  const deckId = await seedDeck(store, [titleSlide("One"), titleSlide("Two"), titleSlide("Three")]);
  const events: DeckChangeEvent[] = [];
  const s = await open({
    store,
    hooks: { onDeckChange: (event) => void events.push(event) },
    ...options,
  });
  return { s, store, deckId, events };
}

describe("deck_apply", () => {
  it("applies the example of 04-semantic.md without errors or warnings", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const { deckId } = expectOk(await s.call("deck_create", { title: "Q3" }));
    const value = expectOk(await s.call("deck_apply", { deckId, ops: semanticExampleOps() }));
    expect(value).toMatchObject({ deckId, revision: 2, changed: true, slideCount: 2 });
    expect(value.diagnostics.filter((d: { severity: string }) => d.severity !== "info")).toEqual(
      [],
    );
    const record = await store.get(deckId, context);
    expect(record?.revision).toBe(2);
    expect(value.slides).toEqual(slideSummaries(record!.deck));
  });

  it("applies the literal chart example of its description without errors or warnings", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const { tools } = await s.client.listTools();
    const description = tools.find((t) => t.name === "deck_apply")?.description ?? "";
    const example = /Chart example: (\{.*\})$/m.exec(description)?.[1];
    expect(example).toBeDefined();
    const { deckId } = expectOk(
      await s.call("deck_create", { ops: [{ op: "addSlide", layout: "blank" }] }),
    );
    const value = expectOk(
      await s.call("deck_apply", { deckId, ops: [JSON.parse(example as string)] }),
    );
    expect(value.diagnostics).toEqual([]);
    const slide = (await store.get(deckId, context))?.deck.slides[0];
    expect(slide?.elements.find((e) => e.type === "chart")).toMatchObject({
      chart: "bar",
      categories: ["Q1", "Q2", "Q3"],
    });
  });

  it("applies the literal pointer example of its description: one run changes, the rest stays", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const { tools } = await s.client.listTools();
    const description = tools.find((t) => t.name === "deck_apply")?.description ?? "";
    const example = /Pointer example: (\{.*\})$/m.exec(description)?.[1];
    expect(example).toBeDefined();
    const run = { text: "Income", font: "Arial", size: 24, color: "#1F2933", bold: true };
    const shape = {
      type: "shape",
      geometry: "rect",
      x: 60,
      y: 60,
      w: 400,
      h: 60,
      text: { paragraphs: [{ runs: [run], align: "center" }] },
    };
    const { deckId } = expectOk(
      await s.call("deck_create", {
        ops: [{ op: "addSlide", layout: "blank" }],
      }),
    );
    expectOk(
      await s.call("deck_apply", {
        deckId,
        ops: [{ op: "addElement", slide: "s1", element: shape }],
      }),
    );
    const value = expectOk(
      await s.call("deck_apply", { deckId, ops: [JSON.parse(example as string)] }),
    );
    expect(value.diagnostics).toEqual([]);
    const element = (await store.get(deckId, context))?.deck.slides[0]?.elements[0];
    expect(element).toEqual({
      id: "e1",
      ...shape,
      text: {
        paragraphs: [{ runs: [{ ...run, text: "Revenue", color: "#2563EB" }], align: "center" }],
      },
    });
  });

  it("an error in the last operation is mcp/operation-failed with a path from the ops array; nothing changes", async () => {
    const { s, store, deckId, events } = await setup();
    const before = await store.get(deckId, context);
    const ops = [
      { op: "setSlot", slide: "s1", slot: "title", value: "Changed" },
      { op: "removeSlide", slide: "s2" },
      { op: "setSlot", slide: "s3", slot: "no-such-slot", value: "x" },
    ];
    const error = expectError(await s.call("deck_apply", { deckId, ops }), "mcp/operation-failed");
    const failing = error.diagnostics?.filter((d) => d.severity === "error") ?? [];
    expect(failing.length).toBeGreaterThan(0);
    for (const d of failing) {
      expect(d.code).toMatch(/^op\//);
      expect(d.path).toMatch(/^\/2(\/|$)/);
    }
    expect(await store.get(deckId, context)).toEqual(before);
    expect(events).toEqual([]);
  });

  it("an operation with an unknown name is mcp/operation-failed, not mcp/invalid-arguments", async () => {
    const { s, store, deckId } = await setup();
    const error = expectError(
      await s.call("deck_apply", { deckId, ops: [titleSlide("ok"), { op: "explode" }] }),
      "mcp/operation-failed",
    );
    expect(error.diagnostics?.find((d) => d.severity === "error")).toMatchObject({
      code: "op/invalid",
      path: "/1/op",
    });
    expect((await store.head(deckId, context))?.revision).toBe(1);
  });

  it("checks only the length of ops", async () => {
    const { s } = await setup();
    const deckId = "d_AAAAAAAAAAAAAAAA";
    expectError(await s.call("deck_apply", { deckId, ops: [] }), "mcp/invalid-arguments");
    const many = Array.from({ length: 1001 }, () => ({ op: "explode" }));
    const error = expectError(
      await s.call("deck_apply", { deckId, ops: many }),
      "mcp/invalid-arguments",
    );
    expect(error.diagnostics?.[0]?.path).toBe("/ops");
  });

  it("a stale expectedRevision is mcp/revision-conflict with the current revision, also for an invalid batch", async () => {
    const { s, store, deckId, events } = await setup();
    expectOk(
      await s.call("deck_apply", {
        deckId,
        expectedRevision: 1,
        ops: [{ op: "setSlot", slide: "s1", slot: "title", value: "First" }],
      }),
    );
    for (const ops of [
      [{ op: "setSlot", slide: "s1", slot: "title", value: "Second" }],
      [{ op: "explode" }],
    ]) {
      const error = expectError(
        await s.call("deck_apply", { deckId, expectedRevision: 1, ops }),
        "mcp/revision-conflict",
      );
      expect(error.data).toEqual({ currentRevision: 2 });
    }
    expect((await store.head(deckId, context))?.revision).toBe(2);
    expect(events.map((e) => e.revision)).toEqual([2]);
  });

  it("a conflict reported by the store is mcp/revision-conflict, without retries", async () => {
    const memory = createMemoryDeckStore();
    let updates = 0;
    const racing: DeckStore = {
      ...memory,
      // Somebody else writes first; this write loses.
      async update(id, input, ctx) {
        updates++;
        await memory.update(id, input, ctx);
        return { ok: false, reason: "conflict" };
      },
    };
    const { s, deckId, events } = await setup({}, racing);
    const error = expectError(
      await s.call("deck_apply", { deckId, ops: [titleSlide("Four")] }),
      "mcp/revision-conflict",
    );
    expect(error.data).toEqual({ currentRevision: 2 });
    expect(updates).toBe(1);
    expect(events).toEqual([]);
  });

  it("a batch that changes nothing is not written: changed false, same revision, no event", async () => {
    const { s, store, deckId, events } = await setup();
    const before = await store.get(deckId, context);
    const value = expectOk(
      await s.call("deck_apply", {
        deckId,
        expectedRevision: 1,
        ops: [
          { op: "moveSlide", slide: "s1", to: 0 },
          { op: "setSlot", slide: "s2", slot: "title", value: "Two" },
        ],
      }),
    );
    expect(value).toMatchObject({
      deckId,
      revision: 1,
      changed: false,
      slideCount: 3,
      slides: [],
      removedSlides: [],
    });
    expect(await store.get(deckId, context)).toEqual(before);
    expect(events).toEqual([]);
  });

  it("two concurrent batches without expectedRevision both apply; events come in revision order", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(store, [titleSlide("One")]);
    const events: DeckChangeEvent[] = [];
    const s = await open({
      store,
      hooks: {
        async onDeckChange(event) {
          // A slow observer: the next change of the deck waits for it.
          await new Promise((resolve) => setTimeout(resolve, 20));
          events.push(event);
        },
      },
    });
    const [a, b] = await Promise.all([
      s.call("deck_apply", { deckId, ops: [titleSlide("A")] }),
      s.call("deck_apply", { deckId, ops: [titleSlide("B")] }),
    ]);
    const revisions = [expectOk(a).revision, expectOk(b).revision].sort();
    expect(revisions).toEqual([2, 3]);
    expect(events.map((e) => [e.type, e.revision])).toEqual([
      ["updated", 2],
      ["updated", 3],
    ]);
    expect(events[1]?.before).toEqual(events[0]?.after);
    expect(events.every((e) => e.tool === "deck_apply" && Object.isFrozen(e.after))).toBe(true);
    const record = await store.get(deckId, context);
    expect(record?.revision).toBe(3);
    expect(record?.deck.slides).toHaveLength(3);
    expect(events[1]?.after).toEqual(record?.deck);
  });

  it("returns the summaries of added and changed slides in deck order and the removed ids, without their text", async () => {
    const { s, store, deckId, events } = await setup();
    const value = expectOk(
      await s.call("deck_apply", {
        deckId,
        ops: [
          { op: "setSlot", slide: "s3", slot: "title", value: "Three, changed" },
          { ...titleSlide("New first"), at: 0 },
          { op: "removeSlide", slide: "s2" },
          { op: "updateSlide", slide: "s3", set: { notes: "Say it slowly." } },
        ],
      }),
    );
    const added = (value.created as { op: number; slide?: string }[]).find((c) => c.op === 1)
      ?.slide as string;
    expect(added).toEqual(expect.any(String));
    const record = await store.get(deckId, context);
    expect(record?.deck.slides.map((slide) => slide.id)).toEqual([added, "s1", "s3"]);
    expect(value).toMatchObject({ revision: 2, changed: true, slideCount: 3 });
    expect(value.slides.map((slide: { id: string }) => slide.id)).toEqual([added, "s3"]);
    const full = slideSummaries(record!.deck);
    expect(value.slides).toEqual([full[0], full[2]]);
    expect(value.slides).toMatchObject([
      { id: added, index: 0, layout: "title", title: "New first" },
      { id: "s3", index: 2, layout: "title", title: "Three, changed", notes: true },
    ]);
    // Speaker notes are not echoed back.
    expect(JSON.stringify(value)).not.toContain("Say it slowly.");
    expect(value.removedSlides).toEqual(["s2"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "updated", deckId, revision: 2, tool: "deck_apply" });
    expect(events[0]?.before?.slides.map((slide) => slide.id)).toEqual(["s1", "s2", "s3"]);
    expect(events[0]?.after).toEqual(record?.deck);
  });

  it("a batch of 1000 addSlide under a small maxResultChars succeeds with …Omitted counters", async () => {
    const { s, store, deckId } = await setup({ limits: { maxResultChars: 2000 } });
    const ops = [
      { op: "removeSlide", slide: "s1" },
      ...Array.from({ length: 999 }, (_, i) => titleSlide(`Slide ${i}`)),
    ];
    const result = await s.call("deck_apply", { deckId, ops });
    const value = expectOk(result);
    expect(value.slideCount).toBe(1001);
    expect(value.slides.length + value.slidesOmitted).toBe(999);
    expect(value.slidesOmitted).toBeGreaterThan(0);
    expect(value.created.length + (value.createdOmitted ?? 0)).toBe(999);
    expect(value.createdOmitted).toBeGreaterThan(0);
    expect(value.removedSlides.length + (value.removedSlidesOmitted ?? 0)).toBe(1);
    expect((result.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(2000);
    expect((await store.get(deckId, context))?.deck.slides).toHaveLength(1001);
  });

  it("a deck whose template the server does not have: semantic operations need a template, canonical ones apply", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(store, [titleSlide("One")], { deckTemplate: "corporate" });
    const s = await open({ store });
    const outlined = expectOk(await s.call("deck_outline", { deckId }));
    expect(outlined.template).toBe("corporate");
    const error = expectError(
      await s.call("deck_apply", { deckId, ops: [titleSlide("Two")] }),
      "mcp/operation-failed",
    );
    expect(error.diagnostics?.[0]).toMatchObject({ code: "op/template-required", path: "/0" });
    const value = expectOk(
      await s.call("deck_apply", {
        deckId,
        ops: [{ op: "updateSlide", slide: "s1", set: { background: { color: "#112233" } } }],
      }),
    );
    expect(value).toMatchObject({ revision: 2, changed: true });
    const record = await store.get(deckId, context);
    expect(record?.deck.slides[0]?.background).toEqual({ color: "#112233" });
    expect(record?.deck.template).toBe("corporate");
  });

  it("a store that answers update with a revision that does not grow by 1 is mcp/internal", async () => {
    const memory = createMemoryDeckStore();
    const broken: DeckStore = {
      ...memory,
      async update(id, input, ctx) {
        const answer = await memory.update(id, input, ctx);
        return answer.ok
          ? { ok: true, record: { ...answer.record, revision: answer.record.revision + 1 } }
          : answer;
      },
    };
    const { s, events } = await setup({}, broken);
    const deckId = (await memory.list({ limit: 1 }, context)).decks[0]?.id as string;
    const error = expectError(
      await s.call("deck_apply", { deckId, ops: [titleSlide("Four")] }),
      "mcp/internal",
    );
    expect(error.errorId).toEqual(expect.any(String));
    expect(error.diagnostics).toBeUndefined();
    // An update answer that breaks the contract is not a write: no committed marker.
    expect(error.data?.committed).toBeUndefined();
    expect(error.data).toBeUndefined();
    expect(events).toEqual([]);
  });

  it("a failure after the store write is mcp/internal with data.committed, deckId and revision", async () => {
    // The real handler writes; an output schema it cannot meet fails the call afterwards.
    const broken = {
      ...deckApply,
      output: z.strictObject({ never: z.literal(true) }),
    } as unknown as ToolDefinition;
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(store, [titleSlide("One")]);
    const events: DeckChangeEvent[] = [];
    const s = await open(
      { store, hooks: { onDeckChange: (event) => void events.push(event) } },
      { tools: [broken] },
    );
    const error = expectError(
      await s.call("deck_apply", { deckId, ops: [titleSlide("Two")] }),
      "mcp/internal",
    );
    expect(error.data).toEqual({ committed: true, deckId, revision: 2 });
    expect((await store.head(deckId, context))?.revision).toBe(2);
    expect(events.map((e) => e.revision)).toEqual([2]);
  });

  it("gives apply the asset catalogue of the deck: a picture not referenced yet can be placed", async () => {
    const store = createMemoryDeckStore();
    const deckId = await seedDeck(store, [titleSlide("One")]);
    const pic = await picture(1);
    expect(await store.putAsset(deckId, pic, context)).toBe(true);
    const s = await open({ store });
    const value = expectOk(await s.call("deck_apply", { deckId, ops: [imageSlide(pic.ref.id)] }));
    expect(value.diagnostics.filter((d: { severity: string }) => d.severity === "error")).toEqual(
      [],
    );
    const record = await store.get(deckId, context);
    expect(record?.deck.assets[pic.ref.id]).toEqual(pic.ref.meta);
  });

  it("returns only the diagnostics of the batch: warnings about unchanged slides are not repeated", async () => {
    const { s, deckId } = await setup();
    const codes = (value: ReturnType<typeof expectOk>) =>
      value.diagnostics.map((d: { code: string; path?: string }) => `${d.code} ${d.path ?? ""}`);
    const offSlide = { type: "shape", geometry: "rect", x: 2000, y: 10, w: 10, h: 10 };
    const added = expectOk(
      await s.call("deck_apply", {
        deckId,
        ops: [{ op: "addElement", slide: "s2", element: offSlide }],
      }),
    );
    expect(codes(added)).toEqual(["schema/element-off-slide /slides/1/elements/2"]);
    const elsewhere = expectOk(
      await s.call("deck_apply", {
        deckId,
        ops: [{ op: "setSlot", slide: "s3", slot: "title", value: "Three, again" }],
      }),
    );
    expect(codes(elsewhere)).toEqual([]);
    const same = expectOk(
      await s.call("deck_apply", {
        deckId,
        ops: [{ op: "setSlot", slide: "s2", slot: "title", value: "Two, again" }],
      }),
    );
    expect(codes(same)).toEqual(["schema/element-off-slide /slides/1/elements/2"]);
  });
});
