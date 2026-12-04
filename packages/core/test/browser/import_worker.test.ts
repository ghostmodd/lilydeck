/**
 * D9 / 05-import.md: `importPptx` runs in a Web Worker (the preview app does that) and
 * produces exactly what it produces on the main thread: same deck, same diagnostics, same
 * asset bytes. Real Worker in Chromium, module type.
 */
import { describe, expect, it } from "vitest";
import { exportPptx } from "../../src/export/index.ts";
import withAssets from "../../src/features/image/fixtures/with_assets.deck.json" with { type: "json" };
import shapeDeck from "../../src/features/shape/fixtures/shape.deck.json" with { type: "json" };
import type { Deck } from "../../src/schema/deck.ts";
import { fixtureStore } from "../support/export.ts";
import { runImport, type ImportOutcome } from "../support/import_worker.ts";

function inWorker(bytes: Uint8Array): Promise<ImportOutcome> {
  const worker = new Worker(new URL("../support/import_worker.ts", import.meta.url), {
    type: "module",
  });
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<ImportOutcome>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(`worker failed: ${event.message}`));
    };
    worker.postMessage(bytes);
  });
}

async function exported(deck: Deck): Promise<Uint8Array> {
  const result = await exportPptx(deck, await fixtureStore());
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
}

describe("D9: import in a Web Worker equals import on the main thread", () => {
  it("D9: deck with pictures", async () => {
    const bytes = await exported(withAssets as Deck);
    const main = await runImport(bytes.slice());
    expect(main.ok).toBe(true);
    expect(Object.keys(main.assets).length).toBeGreaterThan(0);
    expect(await inWorker(bytes.slice())).toEqual(main);
  });

  it("D9: shape deck", async () => {
    const bytes = await exported(shapeDeck as Deck);
    const main = await runImport(bytes.slice());
    expect(main.ok).toBe(true);
    expect(await inWorker(bytes.slice())).toEqual(main);
  });

  it("D9: a broken file gives the same diagnostics, no deck", async () => {
    const garbage = new TextEncoder().encode("not a zip archive");
    const main = await runImport(garbage.slice());
    expect(main.ok).toBe(false);
    expect(await inWorker(garbage.slice())).toEqual(main);
  });
});
