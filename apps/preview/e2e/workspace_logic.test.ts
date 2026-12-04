import { expect, test } from "@playwright/test";
import { type AssetStore, type Deck, type Diagnostic } from "lilideck";
import { importPptx } from "lilideck/import";
import { renderSlide } from "lilideck/render";
import { SlideRenders } from "../src/lib/client/slide_renders.ts";
import { isWorkerResponse, type AssetBytes } from "../src/lib/client/worker/protocol.ts";
import { restoreAssets } from "../src/routes/assets.ts";
import type { ActionReport } from "../src/routes/types.ts";
import { resolveTarget } from "../src/routes/utils.ts";
import { handMadePptx, picture } from "./fixtures.ts";

/**
 * Logic of the workspace that needs no page: it runs in Node through the same public
 * entry points of `lilideck` the app uses.
 */

async function handMade(): Promise<{ deck: Deck; store: AssetStore; assets: AssetBytes[] }> {
  const result = await importPptx(new Uint8Array(handMadePptx().buffer));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const { deck, store } = result.value;
  const assets: AssetBytes[] = [];
  for (const id of Object.keys(deck.assets)) {
    const bytes = await store.get(id);
    if (bytes) assets.push({ id, bytes });
  }
  expect(assets).toHaveLength(1);
  return { deck, store, assets };
}

const codes = (diagnostics: readonly Diagnostic[]) => diagnostics.map((d) => d.code);

test.describe("CR4: a deck from the worker is adopted only with matching asset bytes", () => {
  test("bytes that match the manifest give a store with them", async () => {
    const { deck, assets } = await handMade();
    const restored = await restoreAssets("pptx", deck.assets, assets);
    expect(restored.ok).toBe(true);
    if (restored.ok) expect(await restored.value.has(assets[0]!.id)).toBe(true);
  });

  test("bytes outside the manifest reject the open", async () => {
    const { deck, assets } = await handMade();
    const stray = { id: "f".repeat(64), bytes: assets[0]!.bytes };
    const restored = await restoreAssets("pptx", deck.assets, [...assets, stray]);
    expect(restored.ok).toBe(false);
    expect(codes(restored.diagnostics)).toEqual(["asset/mismatch"]);
  });

  test("a manifest asset without bytes rejects a pptx or a bundle, not a deck JSON", async () => {
    const { deck } = await handMade();
    for (const kind of ["pptx", "bundle"] as const) {
      const restored = await restoreAssets(kind, deck.assets, []);
      expect(restored.ok).toBe(false);
      expect(codes(restored.diagnostics)).toEqual(["asset/missing"]);
    }
    expect((await restoreAssets("json", deck.assets, [])).ok).toBe(true);
  });

  test("other bytes under the manifest id reject the open", async () => {
    const { deck, assets } = await handMade();
    const other = new Uint8Array(picture("gradient").buffer);
    const swapped = [{ id: assets[0]!.id, bytes: other }];
    const restored = await restoreAssets("pptx", deck.assets, swapped);
    expect(restored.ok).toBe(false);
    expect(restored.diagnostics).toEqual([
      expect.objectContaining({
        code: "asset/mismatch",
        data: expect.objectContaining({ field: "id" }),
      }),
    ]);
  });

  test("a manifest entry that differs from the bytes rejects the open", async () => {
    const { deck, assets } = await handMade();
    const id = assets[0]!.id;
    const meta = deck.assets[id]!;
    const manifest = { ...deck.assets, [id]: { ...meta, width: meta.width + 1 } };
    const restored = await restoreAssets("pptx", manifest, assets);
    expect(restored.ok).toBe(false);
    expect(restored.diagnostics).toEqual([
      expect.objectContaining({
        code: "asset/mismatch",
        data: expect.objectContaining({ field: "width" }),
      }),
    ]);
  });

  test("bytes the gate refuses reject the open", async () => {
    const { deck, assets } = await handMade();
    const garbage = [{ id: assets[0]!.id, bytes: new TextEncoder().encode("not an image") }];
    const restored = await restoreAssets("pptx", deck.assets, garbage);
    expect(restored.ok).toBe(false);
    expect(restored.diagnostics.every((d) => d.path === `/assets/${assets[0]!.id}`)).toBe(true);
  });
});

test.describe("CR15: the worker protocol accepts only registered diagnostics", () => {
  const response = (diagnostic: Record<string, unknown>) => ({
    type: "result",
    id: 1,
    kind: "pptx",
    ok: false,
    diagnostics: [{ message: "m", ...diagnostic }],
  });

  test("a registered code with its severity or its second severity", () => {
    expect(isWorkerResponse(response({ code: "import/not-pptx", severity: "error" }))).toBe(true);
    for (const severity of ["warning", "info"]) {
      expect(isWorkerResponse(response({ code: "import/geometry-degraded", severity }))).toBe(true);
    }
  });

  test("an unknown code, a wrong severity or an inherited key is malformed", () => {
    expect(isWorkerResponse(response({ code: "import/made-up", severity: "error" }))).toBe(false);
    expect(isWorkerResponse(response({ code: "import/not-pptx", severity: "info" }))).toBe(false);
    expect(isWorkerResponse(response({ code: "toString", severity: "error" }))).toBe(false);
    expect(isWorkerResponse(response({ code: "__proto__", severity: "error" }))).toBe(false);
  });
});

test.describe("CR16: diagnostics of a batch with deck paths point at the deck", () => {
  test("a deck path in an operations report selects the slide and the element", async () => {
    const { deck } = await handMade();
    const report: ActionReport = { action: "Apply", diagnostics: [], source: "ops", ops: [] };
    const slide = deck.slides[0]!;
    const target = resolveTarget(
      { code: "op/slot-overflow", severity: "warning", message: "m", path: "/slides/0/elements/1" },
      report,
      deck,
    );
    expect(target).toEqual({ slide: slide.id, element: slide.elements[1]!.id });
  });

  test("a batch path still goes through the operation", async () => {
    const { deck } = await handMade();
    const slide = deck.slides[1]!.id;
    const report: ActionReport = {
      action: "Apply",
      diagnostics: [],
      source: "ops",
      ops: [{ op: "removeSlide", slide }],
    };
    const target = resolveTarget(
      { code: "op/invalid", severity: "error", message: "m", path: "/0/slide" },
      report,
      deck,
    );
    expect(target).toEqual({ slide, element: undefined });
  });
});

test.describe("CR22: only new or changed slides are rendered again", () => {
  test("renders are kept per slide and redone on a slide, size or asset URL change", async () => {
    const { deck } = await handMade();
    const rendered: string[] = [];
    const urls = new Map<string, string>();
    const renders = new SlideRenders(
      (d, id, assetUrl) => {
        rendered.push(id);
        return renderSlide(d, id, { assetUrl });
      },
      (id) => urls.get(id),
    );
    const [first, second] = deck.slides;

    const initial = renders.of(deck);
    expect(rendered).toEqual([first!.id, second!.id]);
    expect(renders.of(deck)).toEqual(initial);
    expect(rendered).toHaveLength(2);

    const changed = { ...deck, slides: [first!, { ...second!, notes: "changed" }] };
    renders.of(changed);
    expect(rendered.slice(2)).toEqual([second!.id]);

    urls.set(Object.keys(deck.assets)[0]!, "blob:picture");
    const withUrl = renders.of(changed);
    expect(rendered.slice(3)).toEqual([first!.id]);
    expect(withUrl[0]!.html).toContain("blob:picture");

    renders.of({ ...changed, size: { w: 720, h: 540 } });
    expect(rendered.slice(4)).toEqual([first!.id, second!.id]);
  });
});
