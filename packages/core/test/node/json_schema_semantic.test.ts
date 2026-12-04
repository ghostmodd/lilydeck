import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { defaultTemplate } from "../../src/semantic/template/default_template.ts";
import { FORMAT_VERSION } from "../../src/schema/version.ts";
import example from "../fixtures/spec/04-semantic.example.json" with { type: "json" };

const schemaDir = new URL("../../schema/", import.meta.url);
const compile = (file: string) =>
  new Ajv2020({ allErrors: true }).compile(
    JSON.parse(readFileSync(new URL(file, schemaDir), "utf8")),
  );

describe("04: JSON Schema of operations", () => {
  const validateOps = compile(`ops-${FORMAT_VERSION}.json`);
  const ops = () => (structuredClone(example) as Record<string, unknown>[]).slice(0, 2);

  it("04: the ops JSON Schema accepts the example batch (without the chart slide)", () => {
    expect(validateOps(ops()), JSON.stringify(validateOps.errors)).toBe(true);
  });

  it("04: the ops JSON Schema rejects an unknown field and an unknown operation", () => {
    const withField = ops();
    withField[0]!.colour = 1;
    expect(validateOps(withField)).toBe(false);
    expect(validateOps([{ op: "fly" }])).toBe(false);
  });

  it("04: the ops JSON Schema accepts every operation", () => {
    const element = { type: "shape", geometry: "rect", x: 0, y: 0, w: 1, h: 1 };
    const all = [
      { op: "replaceSlide", slide: "s1", layout: "blank" },
      { op: "removeSlide", slide: "s1" },
      { op: "moveSlide", slide: "s1", to: 0 },
      { op: "setSlot", slide: "s1", slot: "image", value: { asset: "0".repeat(32), alt: "x" } },
      { op: "setSlot", slide: "s1", slot: "body", value: null },
      { op: "updateSlide", slide: "s1", set: { notes: null, background: { color: "#000000" } } },
      { op: "addElement", slide: "s1", element, at: 0 },
      { op: "updateElement", element: "e1", set: { fill: null, x: 3 } },
      { op: "removeElement", element: "e1" },
    ];
    expect(validateOps(all), JSON.stringify(validateOps.errors)).toBe(true);
  });
});

describe("03: JSON Schema of templates", () => {
  const validateTemplate = compile(`template-${FORMAT_VERSION}.json`);

  it("03: the template JSON Schema accepts the built-in template", () => {
    expect(validateTemplate(defaultTemplate), JSON.stringify(validateTemplate.errors)).toBe(true);
  });

  it("03: the template JSON Schema rejects an unknown field", () => {
    const template = structuredClone(defaultTemplate);
    Object.assign(template.layouts[0]!, { colour: 1 });
    expect(validateTemplate(template)).toBe(false);
  });
});
