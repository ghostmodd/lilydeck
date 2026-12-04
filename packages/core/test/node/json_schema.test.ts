import { readFileSync, readdirSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION } from "../../src/schema/version.ts";
import { renderJsonSchemas } from "../../scripts/json_schemas.ts";
import { canonicalExampleDeck } from "../support/spec_examples.ts";

const schemaDir = new URL("../../schema/", import.meta.url);

describe("13: generated JSON Schema", () => {
  it("13: regenerating JSON Schema changes no committed file", () => {
    const generated = renderJsonSchemas();
    const committed = readdirSync(schemaDir).filter((f) => f.endsWith(".json"));
    expect(committed.sort()).toEqual([...generated.keys()].sort());
    for (const [name, content] of generated) {
      expect(readFileSync(new URL(name, schemaDir), "utf8"), name).toBe(content);
    }
  });
});

describe("01: JSON Schema of the deck", () => {
  const schema = JSON.parse(
    readFileSync(new URL(`deck-${FORMAT_VERSION}.json`, schemaDir), "utf8"),
  );
  const validateJson = new Ajv2020({ allErrors: true }).compile(schema);

  it("01: JSON Schema accepts the spec example", () => {
    expect(validateJson(canonicalExampleDeck()), JSON.stringify(validateJson.errors)).toBe(true);
  });

  it("01: JSON Schema rejects a document with an unknown field", () => {
    const deck = canonicalExampleDeck();
    Object.assign(deck.slides[0]!.elements[0]!, { inventedField: 1 });
    expect(validateJson(deck)).toBe(false);
    expect(validateJson.errors).toContainEqual(
      expect.objectContaining({
        keyword: "additionalProperties",
        params: { additionalProperty: "inventedField" },
      }),
    );
  });
});
