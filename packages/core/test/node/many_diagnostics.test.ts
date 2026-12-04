// N1, the slow half: valid inputs whose warnings alone exceed the argument limit of a spread
// call (~120k in V8). Node only: each builds and processes 150k elements.
import { describe, expect, it } from "vitest";
import { createMemoryAssetStore } from "../../src/assets/memory_store.ts";
import { exportPptx } from "../../src/export/index.ts";
import { importPptx } from "../../src/import/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { FORMAT_VERSION } from "../../src/schema/version.ts";
import { apply } from "../../src/semantic/index.ts";
import { buildPptx, sp } from "../support/pptx_builder.ts";

const SLIDES = 30;
const PER_SLIDE = 5000;
const N = SLIDES * PER_SLIDE;
const TIMEOUT = 60_000;

/** A valid deck of N one-point shapes far off the slide: one warning each. */
function offSlideDeck(): Deck {
  let id = 0;
  return {
    version: FORMAT_VERSION,
    size: { w: 960, h: 540 },
    assets: {},
    slides: Array.from({ length: SLIDES }, (_, k) => ({
      id: `s${k + 1}`,
      background: { color: "#FFFFFF" },
      elements: Array.from({ length: PER_SLIDE }, () => ({
        id: `e${++id}`,
        type: "shape" as const,
        geometry: "rect" as const,
        x: 5000,
        y: 5000,
        w: 1,
        h: 1,
      })),
    })),
  };
}

function offSlideWarnings(diagnostics: readonly { code: string }[]): number {
  return diagnostics.filter((d) => d.code === "schema/element-off-slide").length;
}

describe("N1: 150k warnings of a valid input", () => {
  it(
    "N1: apply returns the final validation warnings of a deck with 150k off-slide elements",
    () => {
      const result = apply(offSlideDeck(), []);
      expect(result.ok).toBe(true);
      expect(offSlideWarnings(result.diagnostics)).toBe(N);
    },
    TIMEOUT,
  );

  it(
    "N1: exportPptx exports a deck with 150k off-slide elements and returns every warning",
    async () => {
      const result = await exportPptx(offSlideDeck(), createMemoryAssetStore());
      expect(result.ok).toBe(true);
      expect(offSlideWarnings(result.diagnostics)).toBe(N);
    },
    TIMEOUT,
  );

  it(
    "N1: importPptx imports 150k off-slide shapes instead of failing with import/internal-error",
    async () => {
      let tree = "";
      for (let i = 0; i < PER_SLIDE; i++) {
        tree += sp({ id: i + 2, box: { x: 5000, y: 5000, w: 1, h: 1 } });
      }
      const bytes = buildPptx({ slides: Array.from({ length: SLIDES }, () => ({ tree })) });
      const result = await importPptx(bytes);
      expect(result.ok).toBe(true);
      expect(offSlideWarnings(result.diagnostics)).toBe(N);
    },
    TIMEOUT,
  );
});
