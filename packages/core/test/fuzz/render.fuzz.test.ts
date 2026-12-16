import fc from "fast-check";
import { expect, it } from "vitest";
import { renderSlide } from "../../src/render/index.ts";
import type { RenderOptions } from "../../src/render/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { arbDeck } from "../support/arbitraries.ts";
import { HOSTILE_STRINGS, arbBrokenDeck, arbHostileDeck, slideIds } from "../support/hostile.ts";
import { checkRenderedHtml } from "../support/html_safety.ts";
import { FUZZ_MS, budget } from "./budget.ts";

const timeout = FUZZ_MS + 30_000;

/** Host callbacks: none, valid URLs, and hostile ones that must be refused. */
const arbOptions: fc.Arbitrary<RenderOptions> = fc.oneof(
  fc.constant({}),
  fc
    .func(
      fc.constantFrom(
        undefined,
        "blob:https://host.example/x",
        "https://cdn.example/x.png",
        "data:image/png;base64,AAAA",
        "data:image/svg+xml,<svg onload=alert(1)>",
        "data:text/html,<script>alert(1)</script>",
        ' https://x" onerror="alert(1)',
        ...HOSTILE_STRINGS,
      ),
    )
    .map((url) => ({ assetUrl: (id: string) => url(id) })),
);

function renderAll(deck: Deck, options: RenderOptions): void {
  for (const id of slideIds(deck)) {
    const report = checkRenderedHtml(renderSlide(deck, id, options));
    expect(report.problems).toEqual([]);
  }
  expect(() => renderSlide(deck, "s0", options)).toThrow(RangeError);
}

it(
  "07 criterion: hostile strings in every string field give only whitelisted tags, attributes and schemes",
  () => {
    fc.assert(
      fc.property(arbHostileDeck(arbDeck({ maxSlides: 4, maxElements: 8 })), arbOptions, renderAll),
      budget,
    );
  },
  timeout,
);

it(
  "07 criterion: decks with broken types (string for number, object for color) render safely without throwing",
  () => {
    fc.assert(
      fc.property(
        arbBrokenDeck(arbHostileDeck(arbDeck({ maxSlides: 4, maxElements: 8 }))),
        arbOptions,
        renderAll,
      ),
      budget,
    );
  },
  timeout,
);

it(
  "07 criterion: without assetUrl every picture is a placeholder and nothing is fetched",
  () => {
    fc.assert(
      fc.property(arbDeck({ maxSlides: 4, maxElements: 8 }), (deck) => {
        for (const slide of deck.slides) {
          const html = renderSlide(deck, slide.id);
          const report = checkRenderedHtml(html);
          expect(report.problems).toEqual([]);
          expect(report.sources).toEqual([]);
          const pictures = slide.elements.filter((e) => e.type === "image").length;
          expect(html.split('data-lilydeck-placeholder="image"').length - 1).toBe(pictures);
        }
      }),
      budget,
    );
  },
  timeout,
);
