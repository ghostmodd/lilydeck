/**
 * 14-mcp.md, `deck_import` and its criteria: pptx files from `deck_export` import back,
 * the core's limits (`limit/*`, `importLimits`) and the host's `assetGate`
 * act at import, an aborted import is `mcp/cancelled`, `import/internal-error` never
 * reaches the agent, a failed import creates no deck, and `onDeckChange` reports `created`.
 */
import type { Diagnostic } from "lilydeck";
import type * as CoreImport from "lilydeck/import";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type {
  DeckChangeEvent,
  ErrorEvent,
  LilydeckMcpOptions,
  ToolResultEvent,
} from "../src/types.ts";
import { geotaggedJpeg, zipBomb } from "./support/binary_files.ts";
import { makePng, semanticExampleOps, toBase64 } from "./support/fixtures.ts";
import { connect, eventually, expectError, expectOk, type Session } from "./support/harness.ts";
import { applyStored, pictureSlide, storeContext, withoutLabels } from "./support/stored_decks.ts";
import { createMemoryWorkspace } from "./support/workspace.ts";

/** Makes `importPptx` report an importer defect, as the core does for a bug or a broken store. */
const defect = vi.hoisted(() => ({ on: false }));
vi.mock("lilydeck/import", async (importOriginal) => {
  const original = await importOriginal<typeof CoreImport>();
  return {
    ...original,
    importPptx: (...args: Parameters<typeof original.importPptx>) =>
      defect.on
        ? Promise.resolve({
            ok: false,
            diagnostics: [
              {
                code: "import/internal-error",
                severity: "error",
                message: "Importer defect.",
                data: { error: "secret details at /srv/app" },
              },
            ],
          })
        : original.importPptx(...args),
  };
});

let sessions: Session[] = [];
afterEach(async () => {
  defect.on = false;
  for (const s of sessions) await s.close();
  sessions = [];
});

async function open(options?: LilydeckMcpOptions): Promise<Session> {
  const s = await connect(options);
  sessions.push(s);
  return s;
}

const context = storeContext();

/** A server with one deck of the example batch plus a picture slide per picture. */
async function source(pictures: Uint8Array[] = [geotaggedJpeg()]) {
  const store = createMemoryDeckStore();
  const s = await open({ store });
  const created = expectOk(
    await s.call("deck_create", { title: "Source", ops: semanticExampleOps() }),
  );
  const deckId = created.deckId as string;
  for (const picture of pictures) {
    const added = expectOk(await s.call("asset_add", { deckId, base64: toBase64(picture) }));
    await applyStored(store, deckId, [pictureSlide(added.asset.id)]);
  }
  const exported = async () => {
    const outcome = await s.call("deck_export", { deckId });
    expectOk(outcome);
    const block = outcome.result.content[1];
    if (block?.type !== "resource" || !("blob" in block.resource)) return expect.fail("no blob");
    return block.resource.blob;
  };
  return { store, s, deckId, exported };
}

describe("deck_import", () => {
  it("a pptx from deck_export imports with its assets and reports created", async () => {
    const { store: from, deckId, exported } = await source();
    const store = createMemoryDeckStore();
    const events: DeckChangeEvent[] = [];
    const s = await open({ store, hooks: { onDeckChange: (e) => void events.push(e) } });
    const value = expectOk(
      await s.call("deck_import", { base64: await exported(), title: "Copy" }),
    );
    expect(value).toMatchObject({ revision: 1, slideCount: 3, template: "default" });
    const copy = (await store.get(value.deckId, context))!;
    expect(copy.meta).toMatchObject({ title: "Copy", owner: "anonymous" });
    // A pptx carries no template name: the summary falls back to the server default.
    expect(copy.meta.template).toBeUndefined();

    const refs = await store.listAssets(value.deckId, context);
    expect(refs).toEqual(await from.listAssets(deckId, context));
    for (const ref of refs) {
      expect(await store.getAsset(value.deckId, ref.id, context)).toEqual(
        await from.getAsset(deckId, ref.id, context),
      );
    }

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "created",
      deckId: value.deckId,
      revision: 1,
      tool: "deck_import",
    });
    expect(events[0]?.after).toEqual(copy.deck);
    expect(events[0]?.before).toBeUndefined();
  });

  it("a pptx from deck_export imports into the original deck without provenance labels", async () => {
    const { store: from, deckId, exported } = await source();
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const value = expectOk(await s.call("deck_import", { base64: await exported() }));
    expect(value.diagnosticCounts).toEqual({});
    expect(value.diagnostics).toEqual([]);
    const copy = (await store.get(value.deckId, context))!;
    expect(copy.meta.title).toBeUndefined();
    expect(withoutLabels(copy.deck)).toEqual(
      withoutLabels((await from.get(deckId, context))!.deck),
    );
    expect(Object.keys(copy.deck.assets)).toHaveLength(1);
  });

  it("a zip bomb is mcp/operation-failed with a core limit/* code, and no deck is created", async () => {
    const store = createMemoryDeckStore();
    const events: DeckChangeEvent[] = [];
    const s = await open({ store, hooks: { onDeckChange: (e) => void events.push(e) } });
    const error = expectError(
      await s.call("deck_import", { base64: toBase64(zipBomb("_rels/.rels")) }),
      "mcp/operation-failed",
    );
    expect(error.diagnostics?.map((d) => d.code)).toContainEqual(expect.stringMatching(/^limit\//));
    const garbage = toBase64(new TextEncoder().encode("not a zip"));
    expectError(await s.call("deck_import", { base64: garbage }), "mcp/operation-failed");
    expect((await store.list({ limit: 10 }, context)).decks).toEqual([]);
    expect(events).toEqual([]);
  });

  it("importLimits reach the core", async () => {
    const { exported } = await source();
    const store = createMemoryDeckStore();
    const s = await open({ store, importLimits: { maxSlides: 2 } });
    const error = expectError(
      await s.call("deck_import", { base64: await exported() }),
      "mcp/operation-failed",
    );
    expect(error.diagnostics?.map((d) => d.code)).toContain("limit/slides");
  });

  it("assetGate acts at import: a picture above the host's limit becomes a placeholder", async () => {
    const { exported } = await source([geotaggedJpeg(), makePng(12, 9)]);
    const store = createMemoryDeckStore();
    const s = await open({
      store,
      assetGate: { limits: { maxDimension: 8 } },
      limits: { maxDiagnostics: 1 },
    });
    const value = expectOk(await s.call("deck_import", { base64: await exported() }));
    expect(value.diagnosticCounts["import/image-placeholder"]).toBe(2);
    const total = Object.values(value.diagnosticCounts as Record<string, number>).reduce(
      (sum, n) => sum + n,
      0,
    );
    expect(value.diagnostics).toHaveLength(1);
    expect(value.diagnosticsOmitted).toBe(total - 1);
    const deck = (await store.get(value.deckId, context))!.deck;
    expect(deck.assets).toEqual({});
    expect(await store.listAssets(value.deckId, context)).toEqual([]);
    const types = deck.slides.flatMap((slide) => slide.elements.map((e) => e.type));
    expect(types).not.toContain("image");
  });

  it("an import aborted mid-call is mcp/cancelled, seen by afterTool; no deck is created", async () => {
    const { exported } = await source();
    const controller = new AbortController();
    const workspace = createMemoryWorkspace(
      { "deck.pptx": Buffer.from(await exported(), "base64") },
      async (_ref, call) => {
        controller.abort();
        await eventually(() => call.signal.aborted);
      },
    );
    const store = createMemoryDeckStore();
    const events: ToolResultEvent[] = [];
    const s = await open({ store, workspace, hooks: { afterTool: (e) => void events.push(e) } });
    const pending = s.call("deck_import", { file: "deck.pptx" }, { signal: controller.signal });
    await expect(pending).rejects.toBeDefined();
    await eventually(() => events.length === 1);
    expect(events[0]?.outcome).toMatchObject({ ok: false, error: { code: "mcp/cancelled" } });
    expect((await store.list({ limit: 10 }, context)).decks).toEqual([]);
  });

  it("import/internal-error never reaches the agent: the call is mcp/internal", async () => {
    const store = createMemoryDeckStore();
    const errors: ErrorEvent[] = [];
    const s = await open({ store, hooks: { onError: (e) => void errors.push(e) } });
    defect.on = true;
    const outcome = await s.call("deck_import", { base64: toBase64(zipBomb()) });
    const error = expectError(outcome, "mcp/internal");
    expect(error.diagnostics).toBeUndefined();
    expect(JSON.stringify(outcome.result)).not.toContain("internal-error");
    expect(JSON.stringify(outcome.result)).not.toContain("/srv/app");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.errorId).toBe(error.errorId);
    const reported = errors[0]?.error as { diagnostics?: Diagnostic[] };
    expect(reported.diagnostics?.[0]?.code).toBe("import/internal-error");
    expect((await store.list({ limit: 10 }, context)).decks).toEqual([]);
  });

  it("checks base64 strictly and against maxInlineBytes", async () => {
    const s = await open({ limits: { maxInlineBytes: 8 } });
    for (const bad of ["AAAA AAA", "AAAA!AAA", "AAAAA"]) {
      const error = expectError(
        await s.call("deck_import", { base64: bad }),
        "mcp/invalid-arguments",
      );
      expect(error.diagnostics).toEqual([
        expect.objectContaining({ path: "/base64", data: { reason: "base64" } }),
      ]);
    }
    const large = expectError(
      await s.call("deck_import", { base64: toBase64(new Uint8Array(9)) }),
      "mcp/limit-exceeded",
    );
    expect(large.data).toEqual({ limit: "maxInlineBytes" });
  });

  it("accepts base64 of exactly the default maxInlineBytes (8 MiB): the check is linear", async () => {
    const s = await open();
    const payload = new Uint8Array(8 * 1024 * 1024);
    // Not a presentation: the bytes pass the base64 step and the core refuses them.
    const outcome = await s.call("deck_import", { base64: toBase64(payload) });
    expectError(outcome, "mcp/operation-failed");
  });

  it("file needs a workspace; an unknown file is mcp/file-not-found", async () => {
    const bare = await open();
    expectError(await bare.call("deck_import", { file: "deck.pptx" }), "mcp/unsupported");
    const s = await open({ workspace: createMemoryWorkspace() });
    expectError(await s.call("deck_import", { file: "deck.pptx" }), "mcp/file-not-found");
    expectError(await s.call("deck_import", {}), "mcp/invalid-arguments");
    expectError(
      await s.call("deck_import", { file: "deck.pptx", base64: "AAAA" }),
      "mcp/invalid-arguments",
    );
  });
});
