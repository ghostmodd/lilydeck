/**
 * 14-mcp.md, `deck_export` and its criteria: inline delivery as a `resource` block,
 * workspace delivery that `deck_import` reads back, byte-identical exports of one
 * revision, `assetGate.limits` threaded to the export, the name rules, `overwrite`,
 * `maxInlineBytes`, the `onExport` event and `ownerPolicy`.
 */
import { createMemoryAssetStore } from "lilideck";
import { exportPptx } from "lilideck/export";
import { importPptx } from "lilideck/import";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { ExportEvent, LilideckMcpOptions } from "../src/types.ts";
import { fromBase64 } from "./support/binary_files.ts";
import { makePng, semanticExampleOps, toBase64 } from "./support/fixtures.ts";
import {
  connect,
  expectError,
  expectOk,
  type CallOutcome,
  type Session,
} from "./support/harness.ts";
import { applyStored, pictureSlide, storeContext, withoutLabels } from "./support/stored_decks.ts";
import { createMemoryWorkspace } from "./support/workspace.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options?: LilideckMcpOptions): Promise<Session> {
  session = await connect(options);
  return session;
}

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const context = storeContext();

async function exampleDeck(s: Session, title?: string): Promise<string> {
  const args = { ops: semanticExampleOps(), ...(title === undefined ? {} : { title }) };
  return expectOk(await s.call("deck_create", args)).deckId as string;
}

/** The `resource` block of an inline export. */
function resourceOf(outcome: CallOutcome): {
  uri: string;
  mimeType?: string | undefined;
  blob: string;
} {
  expect(outcome.result.content).toHaveLength(2);
  const block = outcome.result.content[1];
  if (block?.type !== "resource" || !("blob" in block.resource)) {
    return expect.fail(`Expected a resource block with a blob, got ${JSON.stringify(block)}`);
  }
  return block.resource;
}

describe("deck_export", () => {
  it("without a workspace returns the pptx bytes as a resource block (delivery inline)", async () => {
    const store = createMemoryDeckStore();
    const s = await open({ store });
    const deckId = await exampleDeck(s, "Q3 results");
    const outcome = await s.call("deck_export", { deckId });
    const value = expectOk(outcome);
    const resource = resourceOf(outcome);
    const bytes = fromBase64(resource.blob);
    expect(value).toEqual({
      deckId,
      revision: 1,
      format: "pptx",
      name: "Q3 results.pptx",
      bytes: bytes.length,
      mimeType: PPTX,
      delivery: "inline",
      uri: `lilideck://exports/${deckId}/Q3%20results.pptx`,
      diagnostics: [],
    });
    expect(resource).toEqual({ uri: value.uri, mimeType: PPTX, blob: resource.blob });

    const imported = await importPptx(bytes);
    if (!imported.ok) return expect.fail(JSON.stringify(imported.diagnostics));
    const record = await store.get(deckId, context);
    expect(withoutLabels(imported.value.deck)).toEqual(withoutLabels(record!.deck));
  });

  it("with a workspace writes the file (delivery workspace) and deck_import reads it back", async () => {
    const store = createMemoryDeckStore();
    const workspace = createMemoryWorkspace();
    const s = await open({ store, workspace });
    const deckId = await exampleDeck(s, "Board");
    const added = expectOk(await s.call("asset_add", { deckId, base64: toBase64(makePng(4, 3)) }));
    await applyStored(store, deckId, [pictureSlide(added.asset.id)]);
    for (const format of ["pptx", "lilideck"] as const) {
      const outcome = await s.call("deck_export", { deckId, format });
      const value = expectOk(outcome);
      expect(outcome.result.content).toHaveLength(1);
      expect(value).toMatchObject({
        delivery: "workspace",
        name: `Board.${format}`,
        file: `Board.${format}`,
        uri: `memory:///Board.${format}`,
      });
      expect(workspace.files.get(value.file)?.length).toBe(value.bytes);
      expect(workspace.writes.at(-1)).toMatchObject({ deckId, overwrite: false });

      const imported = expectOk(await s.call("deck_import", { file: value.file }));
      const original = (await store.get(deckId, context))!.deck;
      const copy = (await store.get(imported.deckId, context))!.deck;
      if (format === "lilideck") expect(copy).toEqual(original);
      else expect(withoutLabels(copy)).toEqual(withoutLabels(original));
    }
  });

  it("two exports of one revision give identical bytes", async () => {
    const s = await open();
    const deckId = await exampleDeck(s, "Same");
    for (const format of ["pptx", "lilideck"]) {
      const first = resourceOf(await s.call("deck_export", { deckId, format })).blob;
      await new Promise((resolve) => setTimeout(resolve, 5));
      const second = resourceOf(await s.call("deck_export", { deckId, format })).blob;
      expect(second).toBe(first);
    }
  });

  it("an asset admitted under raised assetGate.limits exports in both formats", async () => {
    const wide = makePng(30_001, 1);
    // The default limits refuse it: the export below passes only if the limits are threaded.
    const limits = { maxDimension: 40_000 };
    const store = createMemoryDeckStore();
    const s = await open({ store, assetGate: { limits } });
    const deckId = await exampleDeck(s);
    const added = expectOk(await s.call("asset_add", { deckId, base64: toBase64(wide) }));
    // A canonical element: the cover crop of a picture slot rounds to l + r = 1 at 30001:1.
    const deck = await applyStored(store, deckId, [
      {
        op: "addElement",
        slide: "s1",
        element: { type: "image", asset: added.asset.id, x: 0, y: 0, w: 600, h: 20 },
      },
    ]);

    const assets = createMemoryAssetStore({ limits });
    await assets.put(wide);
    const unthreaded = await exportPptx(deck, assets);
    expect(unthreaded.ok).toBe(false);
    expect(unthreaded.diagnostics.map((d) => d.code)).toContain("asset/too-many-pixels");

    for (const format of ["pptx", "lilideck"]) {
      const value = expectOk(await s.call("deck_export", { deckId, format }));
      expect(value.revision).toBe(2);
    }
  });

  it("name rules: Cyrillic default, invalid names, the extension written once", async () => {
    const s = await open();
    const deckId = await exampleDeck(s, "Отчёт: итоги / 2026");
    expect(expectOk(await s.call("deck_export", { deckId })).name).toBe("Отчёт- итоги - 2026.pptx");
    for (const name of [
      "a/b",
      "a\\b",
      ".hidden",
      "NUL",
      "nul",
      "COM1",
      "end.",
      "end ",
      "NUL.x",
      "CON .x",
      "COM\u00b9",
      "LPT0",
      "\u5b57".repeat(67),
      "x".repeat(101),
      "x".repeat(200),
    ]) {
      const error = expectError(
        await s.call("deck_export", { deckId, name }),
        "mcp/invalid-arguments",
      );
      expect(error.diagnostics?.[0]?.path, name).toBe("/name");
      expect(error.diagnostics?.[0]?.data?.reason, name).toEqual(expect.any(String));
    }
    const longest = `${"x".repeat(100)}.lilideck`;
    expect(
      expectOk(await s.call("deck_export", { deckId, name: longest, format: "lilideck" })).name,
    ).toBe(longest);
    const listed = await s.client.listTools();
    const schema = listed.tools.find((t) => t.name === "deck_export")?.inputSchema as unknown as {
      properties: { name: { maxLength: number } };
    };
    expect(schema.properties.name.maxLength).toBe(longest.length);

    const hieroglyphs = await exampleDeck(s, "\u5b57".repeat(100));
    const cut = expectOk(await s.call("deck_export", { deckId: hieroglyphs })).name as string;
    expect(cut).toBe(`${"\u5b57".repeat(66)}.pptx`);
    expect(new TextEncoder().encode(cut.slice(0, -".pptx".length)).length).toBeLessThanOrEqual(200);
    const device = await exampleDeck(s, "NUL.tar");
    expect(expectOk(await s.call("deck_export", { deckId: device })).name).toBe(
      `deck-${device}.pptx`,
    );
    const pptx = expectOk(await s.call("deck_export", { deckId, name: "report.pptx" }));
    expect(pptx).toMatchObject({
      name: "report.pptx",
      uri: `lilideck://exports/${deckId}/report.pptx`,
    });
    const bundle = expectOk(
      await s.call("deck_export", { deckId, name: "Отчёт.lilideck", format: "lilideck" }),
    );
    expect(bundle).toMatchObject({
      name: "Отчёт.lilideck",
      mimeType: "application/vnd.lilideck+zip",
      uri: `lilideck://exports/${deckId}/${encodeURIComponent("Отчёт.lilideck")}`,
    });

    const untitled = await exampleDeck(s);
    expect(expectOk(await s.call("deck_export", { deckId: untitled })).name).toBe(
      `deck-${untitled}.pptx`,
    );
  });

  it("an existing file is mcp/file-exists without overwrite and replaced with it", async () => {
    const store = createMemoryDeckStore();
    const workspace = createMemoryWorkspace();
    const s = await open({ store, workspace });
    const deckId = await exampleDeck(s, "Plan");
    const first = expectOk(await s.call("deck_export", { deckId }));
    const before = workspace.files.get(first.file);
    // The same bytes again are not a conflict for this workspace.
    expectOk(await s.call("deck_export", { deckId }));

    await applyStored(store, deckId, [
      { op: "addSlide", layout: "title", slots: { title: "More" } },
    ]);
    const error = expectError(await s.call("deck_export", { deckId }), "mcp/file-exists");
    expect(error.message).toContain("Plan.pptx");
    expect(workspace.files.get(first.file)).toEqual(before);

    const replaced = expectOk(await s.call("deck_export", { deckId, overwrite: true }));
    expect(replaced.revision).toBe(2);
    expect(workspace.files.get(first.file)).not.toEqual(before);
    expect(workspace.files.get(first.file)?.length).toBe(replaced.bytes);
  });

  it("a refusal with overwrite already true does not tell the agent to pass overwrite", async () => {
    const s = await open({
      workspace: { read: async () => undefined, write: async () => undefined },
    });
    const deckId = await exampleDeck(s, "Plan");
    const plain = expectError(await s.call("deck_export", { deckId }), "mcp/file-exists");
    expect(plain.message).toContain("overwrite: true");
    const forced = expectError(
      await s.call("deck_export", { deckId, overwrite: true }),
      "mcp/file-exists",
    );
    expect(forced.message).toContain("Plan.pptx");
    expect(forced.message).not.toContain("overwrite");
    expect(forced.data).toEqual({ name: "Plan.pptx" });
  });

  it("a wrong Workspace.write answer is mcp/internal", async () => {
    const s = await open({
      workspace: {
        read: async () => undefined,
        write: async () => ({ uri: 42 }) as unknown as { uri: string },
      },
    });
    const deckId = await exampleDeck(s);
    const error = expectError(await s.call("deck_export", { deckId }), "mcp/internal");
    expect(error.errorId).toBeDefined();
  });

  it("an inline file larger than maxInlineBytes is mcp/limit-exceeded", async () => {
    const s = await open({ limits: { maxInlineBytes: 1000 } });
    const deckId = await exampleDeck(s);
    const error = expectError(await s.call("deck_export", { deckId }), "mcp/limit-exceeded");
    expect(error.data).toEqual({ limit: "maxInlineBytes" });
  });

  it("onExport gets the fields of the export after the file is attached or written", async () => {
    const events: ExportEvent[] = [];
    const s = await open({ hooks: { onExport: (e) => void events.push(e) } });
    const deckId = await exampleDeck(s, "Events");
    const inline = expectOk(await s.call("deck_export", { deckId, format: "lilideck" }));
    expect(events).toHaveLength(1);
    const { context: eventContext, ...fields } = events[0]!;
    expect(fields).toEqual({
      deckId,
      revision: 1,
      format: "lilideck",
      name: "Events.lilideck",
      bytes: inline.bytes,
      delivery: "inline",
      uri: inline.uri,
    });
    expect(eventContext.principal).toEqual({ id: "anonymous" });
    await s.close();

    const workspace = createMemoryWorkspace();
    const w = await open({ workspace, hooks: { onExport: (e) => void events.push(e) } });
    const other = await exampleDeck(w, "Events");
    const written = expectOk(await w.call("deck_export", { deckId: other }));
    expect(events[1]).toMatchObject({
      deckId: other,
      delivery: "workspace",
      uri: written.uri,
      name: "Events.pptx",
      bytes: written.bytes,
    });
    expect(workspace.files.has("Events.pptx")).toBe(true);
  });

  it("under ownerPolicy a foreign principal gets mcp/forbidden", async () => {
    let caller = "alice";
    const s = await open({ auth: { authenticate: () => ({ id: caller }) } });
    const deckId = await exampleDeck(s);
    caller = "bob";
    expectError(await s.call("deck_export", { deckId }), "mcp/forbidden");
    caller = "alice";
    expectOk(await s.call("deck_export", { deckId }));
  });
});
