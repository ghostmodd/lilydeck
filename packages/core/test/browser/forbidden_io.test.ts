/**
 * D4, browser side: the network entry points are stubs that throw and record, in the page and
 * in a Worker (where `importScripts` exists); see test/setup/forbidden_io.ts.
 */
import { describe, expect, it } from "vitest";
import { takeViolations } from "../setup/forbidden_io.ts";

const NAMES = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"] as const;

describe("D4: forbidden network in browser tests", () => {
  it.each(NAMES)("D4: %s throws and is recorded", (name) => {
    const target = (globalThis as unknown as Record<string, unknown>)[name] as (
      ...args: unknown[]
    ) => unknown;
    const construct = /^[A-Z]/.test(name);
    expect(() =>
      construct ? new (target as never as new (u: string) => unknown)("/x") : target("/x"),
    ).toThrow(/forbidden/);
    expect(takeViolations()).toEqual([`${name}()`]);
  });

  it("D4: a swallowed attempt still fails the test through the recorded violation", () => {
    try {
      void fetch("/x");
    } catch {
      // swallowed on purpose
    }
    expect(takeViolations()).toEqual(["fetch()"]);
  });
});
