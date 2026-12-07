// S-M1: importPptx observes an AbortSignal while it runs, not only before it starts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryAssetStore } from "../../src/assets/memory_store.ts";
import type { AssetStore } from "../../src/assets/types.ts";
import { importPptx } from "../../src/import/index.ts";
import { buildPptx, para, pic, run, sp, txBody } from "../support/pptx_builder.ts";
import { makePng } from "../support/png.ts";

function shapes(count: number): string {
  let tree = "";
  for (let i = 0; i < count; i++) {
    tree += sp({ id: i + 2, txBody: txBody(para(run(`shape ${i}`))) });
  }
  return tree;
}

/** Aborts after `delay` ms; returns the error codes and the time from abort to the result. */
async function abortAfter(bytes: Uint8Array, delay: number) {
  const controller = new AbortController();
  let abortedAt: number | undefined;
  setTimeout(() => {
    abortedAt = performance.now();
    controller.abort();
  }, delay);
  const result = await importPptx(bytes, { signal: controller.signal });
  const finished = performance.now();
  return {
    codes: result.diagnostics.filter((d) => d.severity === "error").map((d) => d.code),
    latency: abortedAt === undefined ? undefined : finished - abortedAt,
  };
}

describe("S-M1: abort during a running import", () => {
  it("S-M1: an abort during a large multi-slide import returns import/aborted within a bounded time", async () => {
    // ~40 × 100 shapes: several hundred milliseconds of work without an abort.
    const tree = shapes(100);
    const bytes = buildPptx({ slides: Array.from({ length: 40 }, () => ({ tree })) });
    const { codes, latency } = await abortAfter(bytes, 20);
    expect(codes).toEqual(["import/aborted"]);
    expect(latency).toBeLessThan(250);
  });

  it("S-M1: an abort lands inside one slide with many shapes", async () => {
    const bytes = buildPptx({ slides: [{ tree: shapes(3000) }] });
    const { codes, latency } = await abortAfter(bytes, 20);
    expect(codes).toEqual(["import/aborted"]);
    expect(latency).toBeLessThan(250);
  });
});

/**
 * A store that stores as usual and then schedules an abort (a macrotask); `at.time`
 * is when the abort was scheduled, so a blocked event loop counts toward the latency.
 */
function abortingStore(controller: AbortController, at: { time?: number }): AssetStore {
  const memory = createMemoryAssetStore();
  return {
    put: async (bytes) => {
      const stored = await memory.put(bytes);
      at.time = performance.now();
      setTimeout(() => controller.abort(), 0);
      return stored;
    },
    get: (id) => memory.get(id),
    has: (id) => memory.has(id),
  };
}

describe("N3: abort inside one text body and during the assembly", () => {
  // Without `MessageChannel`, `yieldToMacrotask` waits on a zero timer. Zero timers run in
  // the order they were set, so the abort timer always fires before the next yield resumes:
  // the tests do not depend on how the engine orders timers and messages.
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("N3: an abort lands inside the text of one shape with many paragraphs", async () => {
    // The picture comes first: its `put` schedules the abort right before the text shape is
    // read, so the abort fires while that one text body is converted.
    let paragraphs = "";
    for (let i = 0; i < 40_000; i++) paragraphs += para(run(`paragraph ${i}`));
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({ id: 2, embed: "rIdP" }) + sp({ id: 3, txBody: txBody(paragraphs) }),
          rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: makePng(4, 4, () => [0, 0, 0]) }],
    });
    const controller = new AbortController();
    const at: { time?: number } = {};
    vi.stubGlobal("MessageChannel", undefined);
    const result = await importPptx(bytes, {
      signal: controller.signal,
      store: abortingStore(controller, at),
    });
    const latency = performance.now() - (at.time ?? Number.NaN);
    expect(result.diagnostics.filter((d) => d.severity === "error").map((d) => d.code)).toEqual([
      "import/aborted",
    ]);
    // Converting the whole text body (and then the assembly) takes several times longer.
    expect(latency).toBeLessThan(100);
  });

  it("N3: an abort after the last slide is observed before the assembly steps", async () => {
    // The only picture is on the last slide; its abort fires after the slide loop has no
    // further check, so only the yields around assignIds/normalize/validate can see it.
    const bytes = buildPptx({
      slides: [
        {
          tree: pic({ id: 2, embed: "rIdP" }),
          rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }],
        },
      ],
      parts: [{ name: "ppt/media/image1.png", data: makePng(4, 4, () => [0, 0, 0]) }],
    });
    const controller = new AbortController();
    vi.stubGlobal("MessageChannel", undefined);
    const result = await importPptx(bytes, {
      signal: controller.signal,
      store: abortingStore(controller, {}),
    });
    expect(result.diagnostics.map((d) => d.code)).toEqual(["import/aborted"]);
  });
});

describe("N3: abort inside large tables (decisions.md I120)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("N3: an abort lands while padded 50 × 200 tables are built", async () => {
    // Each frame is a few kilobytes of XML that becomes 10 000 styled cells.
    const rows = '<a:tr h="12700"/>'.repeat(200);
    const grid = '<a:gridCol w="127000"/>'.repeat(50);
    const table = (id: number) =>
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="T"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      '<p:xfrm><a:off x="0" y="0"/><a:ext cx="12700" cy="12700"/></p:xfrm>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
      `<a:tbl><a:tblPr><a:tableStyleId>{00000000-0000-0000-0000-000000000000}</a:tableStyleId></a:tblPr><a:tblGrid>${grid}</a:tblGrid>${rows}</a:tbl>` +
      "</a:graphicData></a:graphic></p:graphicFrame>";
    let tree = pic({ id: 2, embed: "rIdP" });
    for (let i = 0; i < 9; i++) tree += table(10 + i);
    const bytes = buildPptx({
      slides: [{ tree, rels: [{ id: "rIdP", type: "image", target: "../media/image1.png" }] }],
      parts: [{ name: "ppt/media/image1.png", data: makePng(4, 4, () => [0, 0, 0]) }],
    });
    const controller = new AbortController();
    const at: { time?: number } = {};
    vi.stubGlobal("MessageChannel", undefined);
    const result = await importPptx(bytes, {
      signal: controller.signal,
      store: abortingStore(controller, at),
    });
    const latency = performance.now() - (at.time ?? Number.NaN);
    expect(result.diagnostics.filter((d) => d.severity === "error").map((d) => d.code)).toEqual([
      "import/aborted",
    ]);
    expect(latency).toBeLessThan(100);
  });
});
