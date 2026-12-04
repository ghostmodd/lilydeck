/**
 * 08-security.md, "Правила JSON-входа": a map key `__proto__` is rejected, and maps keyed
 * by deck strings never lose or reinterpret such a key (F1 / S-L1).
 */
import { describe, expect, it } from "vitest";
import { normalize } from "../../src/normalize.ts";
import { DeckSchema } from "../../src/schema/deck.ts";
import { safeRecord } from "../../src/schema/safe_record.ts";
import { normalizeBySchema } from "../../src/schema/walk.ts";
import { validate } from "../../src/validate.ts";
import { z } from "zod";
import { canonicalExampleDeck } from "../support/spec_examples.ts";

const ASSET = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";

/** The 01 example with extra JSON spliced into the manifest, parsed as `JSON.parse` would. */
function deckWithManifestEntry(entry: string): unknown {
  const json = JSON.stringify(canonicalExampleDeck()).replace('"assets":{', `"assets":{${entry},`);
  return JSON.parse(json);
}

describe("F1 / S-L1: __proto__ keys in maps", () => {
  it("F1: validate rejects an own __proto__ manifest key with schema/invalid-value at the key", () => {
    const deck = deckWithManifestEntry('"__proto__":{"type":"text/html","evil":"<script>"}');
    const result = validate(deck);
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "schema/invalid-value",
        path: "/assets/__proto__",
        data: { reason: "key" },
      }),
    );
  });

  it("F1: a __proto__ manifest key with valid metadata is rejected too", () => {
    const deck = deckWithManifestEntry(
      '"__proto__":{"type":"image/png","bytes":1,"width":1,"height":1}',
    );
    expect(validate(deck).diagnostics.map((d) => `${d.code} ${d.path}`)).toEqual([
      "schema/invalid-value /assets/__proto__",
    ]);
  });

  it("F1: constructor and prototype manifest keys fail the asset id pattern", () => {
    for (const key of ["constructor", "prototype", "toString"]) {
      const deck = deckWithManifestEntry(
        `"${key}":{"type":"image/png","bytes":1,"width":1,"height":1}`,
      );
      expect(validate(deck).ok, key).toBe(false);
    }
  });

  it("F1: safeRecord keeps the record kind and checks other keys as usual", () => {
    const schema = safeRecord(z.string().regex(/^[a-z]+$/), z.number());
    expect(schema._zod.def.type).toBe("record");
    expect(schema.safeParse({ a: 1, b: 2 }).success).toBe(true);
    const bad = schema.safeParse(JSON.parse('{"__proto__":1,"a":"x","B":1}'));
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => [i.code, i.path.join("/")])).toEqual([
      ["invalid_key", "__proto__"],
      ["invalid_type", "a"],
      ["invalid_key", "B"],
    ]);
    // A clone made by .refine keeps the check.
    const refined = schema.refine(() => true);
    expect(refined.safeParse(JSON.parse('{"__proto__":1}')).success).toBe(false);
  });

  it("F1: the generated JSON Schema of the manifest is unchanged by the guard", () => {
    const json = z.toJSONSchema(DeckSchema, { unrepresentable: "any" }) as unknown as {
      properties: { assets: { type: string; propertyNames: unknown } };
    };
    expect(json.properties.assets.type).toBe("object");
    expect(json.properties.assets.propertyNames).toEqual(
      expect.objectContaining({ pattern: "^[0-9a-f]{32}$" }),
    );
  });

  it("F1: normalize keeps a __proto__ key of an unvalidated value as data, not as a prototype", () => {
    const deck = deckWithManifestEntry('"__proto__":{"type":"image/png"}') as ReturnType<
      typeof canonicalExampleDeck
    >;
    const result = normalize(deck);
    expect(Object.getPrototypeOf(result.assets)).toBe(Object.prototype);
    // Unreferenced, so rule 5 drops it; the referenced entry stays.
    expect(Object.keys(result.assets)).toEqual([ASSET]);
  });

  it("F1: normalizeBySchema does not treat inherited names as schema fields", () => {
    const value = JSON.parse('{"version":"0.1","constructor":1,"__proto__":{"x":1}}');
    const result = normalizeBySchema(DeckSchema, value) as Record<string, unknown>;
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.hasOwn(result, "__proto__")).toBe(true);
    expect(result.constructor).toBe(1);
  });
});
