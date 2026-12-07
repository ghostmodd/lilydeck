/**
 * 14-mcp.md, `deck_import` and its criteria: `.lilideck` and pptx files from `deck_export`
 * import back, the core's limits (`limit/*`, `importLimits`) and the host's `assetGate`
 * act at import, an aborted import is `mcp/cancelled`, `import/internal-error` never
 * reaches the agent, a failed import creates no deck, and `onDeckChange` reports `created`.
 */
import type { Diagnostic } from "lilideck";
import { defaultTemplate } from "lilideck/semantic";
import type * as CoreImport from "lilideck/import";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type {
  DeckChangeEvent,
  ErrorEvent,
  LilideckMcpOptions,
  ToolResultEvent,
} from "../src/types.ts";
import { geotaggedJpeg, zipBomb } from "./support/binary_files.ts";
import { makePng, semanticExampleOps, toBase64 } from "./support/fixtures.ts";
import { connect, eventually, expectError, expectOk, type Session } from "./support/harness.ts";
import { applyStored, pictureSlide, storeContext, withoutLabels } from "./support/stored_decks.ts";
import { createMemoryWorkspace } from "./support/workspace.ts";

/** Makes `importPptx` report an importer defect, as the core does for a bug or a broken store. */
const defect = vi.hoisted(() => ({ on: false }));
vi.mock("lilideck/import", async (importOriginal) => {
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

async function open(options?: LilideckMcpOptions): Promise<Session> {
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
  const exported = async (format: "pptx" | "lilideck") => {
    const outcome = await s.call("deck_export", { deckId, format });
    expectOk(outcome);
    const block = outcome.result.content[1];
    if (block?.type !== "resource" || !("blob" in block.resource)) return expect.fail("no blob");
    return block.resource.blob;
  };
  return { store, s, deckId, exported };
}

describe("deck_import", () => {
  it("a .lilideck from deck_export imports into a deck equal to the original, assets included", async () => {
    const { store: from, deckId, exported } = await source();
    const store = createMemoryDeckStore();
    const events: DeckChangeEvent[] = [];
    const s = await open({ store, hooks: { onDeckChange: (e) => void events.push(e) } });
    const value = expectOk(
      await s.call("deck_import", {
        base64: await exported("lilideck"),
        format: "lilideck",
        title: "Copy",
      }),
    );
    expect(value).toMatchObject({ revision: 1, slideCount: 3, template: "default" });
    const original = (await from.get(deckId, context))!;
    const copy = (await store.get(value.deckId, context))!;
    expect(copy.deck).toEqual(original.deck);
    expect(copy.meta).toMatchObject({ title: "Copy", owner: "anonymous" });
    expect(copy.meta.template).toBe("default");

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
    const value = expectOk(await s.call("deck_import", { base64: await exported("pptx") }));
    expect(value.diagnosticCounts).toEqual({});
    expect(value.diagnostics).toEqual([]);
    const copy = (await store.get(value.deckId, context))!;
    expect(copy.meta.title).toBeUndefined();
    expect(withoutLabels(copy.deck)).toEqual(
      withoutLabels((await from.get(deckId, context))!.deck),
    );
    expect(Object.keys(copy.deck.assets)).toHaveLength(1);
  });

  it("records deck.template in meta.template: deck_list shows the template deck_outline reports", async () => {
    // A template the importing server does not use by default, so that the summary cannot
    // get the right name from the server default by luck. Only the container carries
    // deck.template: a pptx has no provenance labels.
    const brand = { ...structuredClone(defaultTemplate), name: "brand" };
    const origin = await open({ templates: [brand] });
    const created = expectOk(
      await origin.call("deck_create", { title: "Brand", ops: semanticExampleOps() }),
    );
    expect(created.template).toBe("brand");
    const exported = await origin.call("deck_export", {
      deckId: created.deckId,
      format: "lilideck",
    });
    expectOk(exported);
    const block = exported.result.content[1];
    if (block?.type !== "resource" || !("blob" in block.resource)) return expect.fail("no blob");

    const store = createMemoryDeckStore();
    const s = await open({ store, templates: [defaultTemplate, brand] });
    const value = expectOk(
      await s.call("deck_import", { base64: block.resource.blob, format: "lilideck" }),
    );
    expect(value.template).toBe("brand");
    expect((await store.head(value.deckId, context))?.meta.template).toBe("brand");

    const { decks } = expectOk(await s.call("deck_list", { limit: 50 }));
    const listed = decks.find((d: { deckId: string }) => d.deckId === value.deckId);
    const outlined = expectOk(await s.call("deck_outline", { deckId: value.deckId }));
    expect(listed.template).toBe("brand");
    expect(listed.template).toBe(outlined.template);
  });

  it("the format defaults to the extension of file", async () => {
    const { exported } = await source();
    const bundle = Buffer.from(await exported("lilideck"), "base64");
    const workspace = createMemoryWorkspace({
      "deck.LILIDECK": bundle,
      "deck.bin": bundle,
      "deck.pptx": Buffer.from(await exported("pptx"), "base64"),
    });
    const s = await open({ workspace });
    expectOk(await s.call("deck_import", { file: "deck.LILIDECK" }));
    expectOk(await s.call("deck_import", { file: "deck.pptx" }));
    expectOk(await s.call("deck_import", { file: "deck.bin", format: "lilideck" }));
    // Read as pptx, a container is not a presentation.
    expectError(await s.call("deck_import", { file: "deck.bin" }), "mcp/operation-failed");
  });

  it("a zip bomb is mcp/operation-failed with a core limit/* code, and no deck is created", async () => {
    const store = createMemoryDeckStore();
    const events: DeckChangeEvent[] = [];
    const s = await open({ store, hooks: { onDeckChange: (e) => void events.push(e) } });
    for (const [format, entry] of [
      ["pptx", "_rels/.rels"],
      ["lilideck", "deck.json"],
    ]) {
      const error = expectError(
        await s.call("deck_import", { base64: toBase64(zipBomb(entry)), format }),
        "mcp/operation-failed",
      );
      expect(error.diagnostics?.map((d) => d.code)).toContainEqual(
        expect.stringMatching(/^limit\//),
      );
    }
    const garbage = toBase64(new TextEncoder().encode("not a zip"));
    expectError(await s.call("deck_import", { base64: garbage }), "mcp/operation-failed");
    expect((await store.list({ limit: 10 }, context)).decks).toEqual([]);
    expect(events).toEqual([]);
  });

  it("importLimits reach the core", async () => {
    const { exported } = await source();
    const store = createMemoryDeckStore();
    const s = await open({ store, importLimits: { maxSlides: 2 } });
    for (const format of ["pptx", "lilideck"] as const) {
      const base64 = await exported(format);
      const outcome = await s.call("deck_import", { base64, format });
      if (format === "pptx") {
        const error = expectError(outcome, "mcp/operation-failed");
        expect(error.diagnostics?.map((d) => d.code)).toContain("limit/slides");
      } else {
        // A container has no slide limit (02-assets.md): the name is checked and ignored.
        expectOk(outcome);
      }
    }
  });

  it("assetGate acts at import: a picture above the host's limit becomes a placeholder", async () => {
    const { exported } = await source([geotaggedJpeg(), makePng(12, 9)]);
    const store = createMemoryDeckStore();
    const s = await open({
      store,
      assetGate: { limits: { maxDimension: 8 } },
      limits: { maxDiagnostics: 1 },
    });
    const value = expectOk(await s.call("deck_import", { base64: await exported("pptx") }));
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
      { "deck.pptx": Buffer.from(await exported("pptx"), "base64") },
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
    // Not a container: the bytes pass the base64 step and the core refuses them.
    const outcome = await s.call("deck_import", { base64: toBase64(payload), format: "lilideck" });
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
