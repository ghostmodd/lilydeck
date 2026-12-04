import { describe, expect, it } from "vitest";
import { createDeck } from "../create_deck.ts";
import type { Deck } from "../schema/deck.ts";
import { validate } from "../validate.ts";
import { apply } from "./apply.ts";
import context from "./fixtures/showcase.context.json" with { type: "json" };
import deck from "./fixtures/showcase.deck.json" with { type: "json" };
import ops from "./fixtures/showcase.ops.json" with { type: "json" };
import type { Op } from "./ops/schema.ts";
import { defaultTemplate } from "./template/default_template.ts";

describe("03: demo deck showcase", () => {
  const result = apply(createDeck(), ops as Op[], {
    template: defaultTemplate,
    assets: context.assets as never,
  });

  it("03: showcase is built by operations without warnings, one slide per layout of release 0.1", () => {
    expect(result.ok).toBe(true);
    expect(result.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
    const slides = result.ok ? result.value.deck.slides : [];
    expect(slides.map((s) => s.layout)).toEqual(defaultTemplate.layouts.map((l) => l.name));
  });

  it("03: the committed showcase deck is the result of its operations and passes validate", () => {
    expect(result.ok && result.value.deck).toEqual(deck);
    expect(validate(deck as Deck).diagnostics).toEqual([]);
  });

  it("03: showcase has Russian and English text", () => {
    const text = JSON.stringify(ops);
    expect(text).toMatch(/[А-Яа-я]/);
    expect(text).toMatch(/[A-Za-z]{4,} [A-Za-z]{4,}/);
  });
});
