/**
 * V10 (decisions.md): `sax` is bundled into the built `lilydeck/import`, and it works in a
 * browser without Node polyfills. The test loads the BUILT bundle (globalSetup builds it into
 * `.vitest/built/`), imports a pptx with it and compares the result with the source import.
 */
import { describe, expect, it } from "vitest";
import { exportPptx } from "../../src/export/index.ts";
import withAssets from "../../src/features/image/fixtures/with_assets.deck.json" with { type: "json" };
import { importPptx } from "../../src/import/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { fixtureStore } from "../support/export.ts";

type Built = { importPptx: typeof importPptx };
const BUILT = "/.vitest/built/import.js";

describe("V10: the built import entry point in a browser", () => {
  it("V10: the page has no Node globals, so nothing is polyfilled", () => {
    expect(typeof process).toBe("undefined");
    expect(typeof Buffer).toBe("undefined");
  });

  it("V10: dist import.js (sax inside) imports a pptx like the sources do", async () => {
    const built = (await import(/* @vite-ignore */ BUILT)) as Built;
    const exported = await exportPptx(withAssets as Deck, await fixtureStore());
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    const fromBuilt = await built.importPptx(exported.value.slice());
    const fromSource = await importPptx(exported.value.slice());
    expect(fromBuilt.diagnostics).toEqual(fromSource.diagnostics);
    expect(fromBuilt.ok).toBe(true);
    expect(fromBuilt.ok && fromBuilt.value.deck).toEqual(fromSource.ok && fromSource.value.deck);
    expect(fromBuilt.ok && fromBuilt.value.deck.slides.length).toBeGreaterThan(0);
  });
});
