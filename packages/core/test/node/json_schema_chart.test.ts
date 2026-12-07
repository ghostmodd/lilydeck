import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import reference from "../../src/features/chart/fixtures/chart.deck.json" with { type: "json" };
import { FORMAT_VERSION } from "../../src/schema/version.ts";

const schema = JSON.parse(
  readFileSync(new URL(`../../schema/deck-${FORMAT_VERSION}.json`, import.meta.url), "utf8"),
);
const validateJson = new Ajv2020({ allErrors: true }).compile(schema);

type Loose = Record<string, unknown>;
/** The reference deck with `patch` applied to chart `i` of slide `s`. */
function withChart(s: number, i: number, patch: (chart: Loose) => void): unknown {
  const deck = structuredClone(reference) as { slides: { elements: Loose[] }[] };
  patch(deck.slides[s]!.elements[i]!);
  return deck;
}

describe("chart: generated JSON Schema (decisions.md I108)", () => {
  it("chart: JSON Schema accepts the reference deck", () => {
    expect(validateJson(reference), JSON.stringify(validateJson.errors)).toBe(true);
  });

  it("chart: JSON Schema rejects fields of another kind and a second pie series", () => {
    const cases = [
      withChart(2, 0, (c) => (c.direction = "horizontal")),
      withChart(2, 0, (c) => (c.grouping = "stacked")),
      withChart(3, 0, (c) => (c.categoryAxisTitle = "x")),
      withChart(3, 0, (c) => (c.valueAxisTitle = "x")),
      withChart(3, 0, (c) => (c.series as unknown[]).push({ name: "x", values: [1, 1, 1, 1] })),
    ];
    cases.push(
      withChart(3, 0, (c) => (c.secondaryValueFormat = "0%")),
      withChart(3, 0, (c) => (c.gridlines = false)),
      withChart(2, 0, (c) => (c.gapWidth = 50)),
      withChart(0, 0, (c) => (c.valueFormat = "0.000%")),
      withChart(0, 0, (c) => (c.gapWidth = 501)),
      withChart(3, 0, (c) => (c.categoryAxis = false)),
      withChart(3, 0, (c) => (c.valueScale = { max: 1 })),
      withChart(0, 0, (c) => ((c.series as Loose[])[0]!.labelPosition = "top")),
    );
    for (const deck of cases) expect(validateJson(deck)).toBe(false);
    expect(validateJson(withChart(2, 0, (c) => (c.gridlines = false)))).toBe(true);
    expect(validateJson(withChart(0, 0, (c) => (c.grouping = "stacked")))).toBe(true);
    expect(validateJson(withChart(2, 0, (c) => (c.valueAxisTitle = "x")))).toBe(true);
  });

  it("chart: JSON Schema declares the counts and lengths of the chart rules", () => {
    const many = Array.from({ length: 201 }, (_, i) => `c${i}`);
    expect(validateJson(withChart(0, 0, (c) => (c.categories = many)))).toBe(false);
    expect(validateJson(withChart(0, 0, (c) => (c.categories = [])))).toBe(false);
    expect(validateJson(withChart(0, 0, (c) => (c.series = [])))).toBe(false);
    expect(validateJson(withChart(0, 0, (c) => (c.title = "x".repeat(501))))).toBe(false);
    expect(validateJson(withChart(0, 0, (c) => (c.title = "x".repeat(500))))).toBe(true);
  });
});
