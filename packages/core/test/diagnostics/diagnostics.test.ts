import { describe, expect, it } from "vitest";
import {
  DIAGNOSTIC_CODES,
  appendPointer,
  createSink,
  diagnostic,
  fail,
  ok,
  pointer,
  toResult,
} from "../../src/diagnostics/index.ts";

describe("10: diagnostics helpers", () => {
  it("10: severity comes from the registry", () => {
    for (const code of Object.keys(DIAGNOSTIC_CODES) as (keyof typeof DIAGNOSTIC_CODES)[]) {
      expect(diagnostic(code, "m").severity).toBe(DIAGNOSTIC_CODES[code].severity);
    }
  });

  it("10: a second severity is accepted only where the registry allows it", () => {
    expect(diagnostic("import/geometry-degraded", "m", { severity: "info" }).severity).toBe("info");
    expect(() => diagnostic("import/fill-degraded", "m", { severity: "info" })).toThrow(TypeError);
  });

  it("10: ok is false iff there is an error", () => {
    const sink = createSink();
    sink.add("schema/orphan-asset", "w");
    expect(sink.result(1)).toEqual({
      ok: true,
      value: 1,
      diagnostics: [expect.objectContaining({ severity: "warning" })],
    });
    sink.add("schema/duplicate-id", "e", { path: "/slides/0/id" });
    expect(sink.result(1).ok).toBe(false);
    expect(toResult(1, [])).toEqual({ ok: true, value: 1, diagnostics: [] });
    expect(() => ok(1, [diagnostic("schema/duplicate-id", "e")])).toThrow(TypeError);
    expect(() => fail([diagnostic("schema/orphan-asset", "w")])).toThrow(TypeError);
  });

  it("10: JSON Pointer escapes ~ and /", () => {
    expect(pointer()).toBe("");
    expect(pointer("slides", 2, "elements", 0)).toBe("/slides/2/elements/0");
    expect(pointer("a/b", "c~d")).toBe("/a~1b/c~0d");
    expect(appendPointer("/slides/0", "id")).toBe("/slides/0/id");
  });
});
