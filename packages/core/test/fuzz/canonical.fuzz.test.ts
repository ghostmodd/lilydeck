import fc from "fast-check";
import { expect, it } from "vitest";
import { normalize, validate } from "../../src/index.ts";
import { arbDeck } from "../support/arbitraries.ts";
import { canonicalExampleDeck } from "../support/spec_examples.ts";
import { FUZZ_MS, budget } from "./budget.ts";

const timeout = FUZZ_MS + 30_000;

it(
  "10: validate never throws and keeps its result invariants on arbitrary input",
  () => {
    const corrupted = fc.oneof(
      fc.anything({ withNullPrototype: true, withObjectString: true }),
      fc.jsonValue({ depthSize: "large" }),
      fc.tuple(fc.jsonValue(), fc.jsonValue()).map(([slides, assets]) => ({
        ...canonicalExampleDeck(),
        slides,
        assets,
      })),
    );
    fc.assert(
      fc.property(corrupted, (input) => {
        const result = validate(input);
        expect(result.ok).toBe(!result.diagnostics.some((d) => d.severity === "error"));
        for (const d of result.diagnostics) {
          if (d.code.startsWith("schema/") && d.severity === "error")
            expect(d.path).toBeTypeOf("string");
        }
      }),
      budget,
    );
  },
  timeout,
);

it(
  "01: normalize is idempotent and keeps decks valid",
  () => {
    fc.assert(
      fc.property(arbDeck({ maxSlides: 8, maxElements: 12 }), (deck) => {
        const once = normalize(deck);
        expect(normalize(once)).toEqual(once);
        expect(validate(once).ok).toBe(true);
      }),
      budget,
    );
  },
  timeout,
);
