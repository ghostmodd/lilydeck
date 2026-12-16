/**
 * 08-security.md, "Правила JSON-входа", for the semantic inputs (F1 / S-L1): a map key
 * `__proto__` in operation slots, `context.assets` or theme colors is an error, never
 * silently dropped; inherited names are never taken for map entries.
 */
import { describe, expect, it } from "vitest";
import { createDeck } from "../create_deck.ts";
import type { Deck } from "../schema/deck.ts";
import { apply } from "./apply.ts";
import type { Op } from "./ops/schema.ts";
import { defaultTemplate } from "./template/default_template.ts";
import { themeResolver } from "./template/resolve.ts";
import type { Template } from "./template/schema.ts";
import { validateTemplate } from "./template/validate_template.ts";

const deck = (): Deck => createDeck();
const codes = (diagnostics: { code: string; path?: string }[]) =>
  diagnostics.map((d) => `${d.code} ${d.path ?? ""}`);

describe("F1 / S-L1: __proto__ keys in semantic inputs", () => {
  it("F1: addSlide slots with an own __proto__ key is op/invalid at the key", () => {
    const ops = JSON.parse(
      '[{"op":"addSlide","layout":"title","slots":{"__proto__":"x","title":"Hi"}}]',
    ) as Op[];
    const result = apply(deck(), ops, { template: defaultTemplate });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "op/invalid",
        path: "/0/slots/__proto__",
        data: expect.objectContaining({ reason: "schema/invalid-value" }),
      }),
    );
  });

  it("F1: updateElement set with an own __proto__ key or segment is an error at the key", () => {
    const built = apply(deck(), [{ op: "addSlide", layout: "title", slots: { title: "Hi" } }], {
      template: defaultTemplate,
    });
    if (!built.ok) throw new Error("setup");
    const update = (set: string) =>
      apply(
        built.value.deck,
        JSON.parse(`[{"op":"updateElement","element":"e1","set":${set}}]`) as Op[],
      );
    const own = update('{"__proto__":{"x":1}}');
    expect(own.ok).toBe(false);
    expect(codes(own.diagnostics)).toEqual(["op/invalid /0/set/__proto__"]);
    const segment = update('{"/__proto__/x":1}');
    expect(codes(segment.diagnostics)).toEqual(["op/invalid-path /0/set/~1__proto__~1x"]);
  });

  it("F1: context.assets with an own __proto__ key is schema/invalid-value at /assets/__proto__", () => {
    const result = apply(deck(), [], { assets: JSON.parse('{"__proto__":{"evil":1}}') });
    expect(result.ok).toBe(false);
    expect(codes(result.diagnostics)).toContain("schema/invalid-value /assets/__proto__");
  });

  it("F1: theme colors with an own __proto__ key fail validateTemplate", () => {
    const template = JSON.parse(
      JSON.stringify(defaultTemplate).replace('"colors":{', '"colors":{"__proto__":"#000000",'),
    ) as unknown;
    const result = validateTemplate(template);
    expect(result.ok).toBe(false);
    expect(codes(result.diagnostics)).toContain("schema/invalid-value /theme/colors/__proto__");
  });

  it("F1: an inherited name is not a theme color", () => {
    const template = structuredClone(defaultTemplate) as Template;
    const resolve = themeResolver(template);
    expect(resolve.color("$constructor")).toBe("$constructor");
    expect(resolve.color("$toString")).toBe("$toString");
    const layout = template.layouts[0]!;
    layout.background = { color: "$constructor" };
    expect(codes(validateTemplate(template).diagnostics)).toContain(
      "schema/template-invalid /layouts/0/background/color",
    );
  });
});
