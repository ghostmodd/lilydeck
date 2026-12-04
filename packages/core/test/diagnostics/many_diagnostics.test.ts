// N1: an input that yields more diagnostics than a call takes arguments (~120k in V8) still
// gives a result: no public function spreads an input-sized array into a call.
import { describe, expect, it } from "vitest";
import { createMemoryAssetStore } from "../../src/assets/memory_store.ts";
import { createSink, diagnostic } from "../../src/diagnostics/index.ts";
import { exportPptx } from "../../src/export/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { FORMAT_VERSION } from "../../src/schema/version.ts";
import { apply } from "../../src/semantic/index.ts";
import { defaultTemplate } from "../../src/semantic/template/default_template.ts";
import { validateTemplate } from "../../src/semantic/template/validate_template.ts";
import { validate } from "../../src/validate.ts";

/** Well past the argument limit of a spread call. */
const N = 200_000;
const PER_SLIDE = 5000;

/** A deck of N empty element objects: one `schema/missing-field` error each at least. */
function invalidDeck(): Deck {
  const elements = Array<unknown>(PER_SLIDE).fill({});
  return {
    version: FORMAT_VERSION,
    size: { w: 960, h: 540 },
    assets: {},
    slides: Array.from({ length: N / PER_SLIDE }, (_, k) => ({
      id: `s${k + 1}`,
      background: { color: "#FFFFFF" },
      elements,
    })),
  } as unknown as Deck;
}

const EMPTY: Deck = { version: FORMAT_VERSION, size: { w: 960, h: 540 }, assets: {}, slides: [] };

describe("N1: input-sized diagnostics never overflow a call", () => {
  it("N1: the sink appends any number of diagnostics with pushAll", () => {
    const sink = createSink();
    const one = diagnostic("schema/element-off-slide", "m");
    sink.pushAll(Array<typeof one>(300_000).fill(one));
    sink.push(one);
    expect(sink.diagnostics).toHaveLength(300_001);
  });

  it("N1: validate returns every diagnostic of a deck with 200k invalid elements", () => {
    const result = validate(invalidDeck());
    expect(result.ok).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(N);
  });

  it("N1: validateTemplate returns every diagnostic of 200k invalid theme colors", () => {
    const colors = Object.fromEntries(Array.from({ length: N }, (_, i) => [`c${i}`, 1]));
    const result = validateTemplate({
      ...defaultTemplate,
      theme: { ...defaultTemplate.theme, colors },
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(N);
  });

  it("N1: apply returns every diagnostic of an invalid deck and of 200k invalid context.assets", () => {
    expect(apply(invalidDeck(), []).diagnostics.length).toBeGreaterThanOrEqual(N);
    const assets = Object.fromEntries(Array.from({ length: N }, (_, i) => [`bad${i}`, 1]));
    const result = apply(EMPTY, [], { assets } as never);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(N);
  });

  it("N1: exportPptx returns every diagnostic of a deck with 200k invalid elements", async () => {
    const result = await exportPptx(invalidDeck(), createMemoryAssetStore());
    expect(result.ok).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(N);
  });
});
