/**
 * D4: the test setup refuses network and disk access from core sources, and a refused attempt
 * fails the test even if the caller swallows the exception.
 */
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { forbidCallersMatching } from "../setup/forbidden_io_node.ts";
import { takeViolations } from "../setup/forbidden_io.ts";
import { probeNetwork, probeReadFile, probeReadFileAsync } from "../support/io_probe.ts";

const self = fileURLToPath(import.meta.url);

describe("D4: forbidden I/O in tests", () => {
  it("D4: tests may read fixtures from disk", async () => {
    expect(readFileSync(self, "utf8")).toContain("D4");
    expect((await readFile(self, "utf8")).length).toBeGreaterThan(0);
    expect(takeViolations()).toEqual([]);
  });

  it.each(["fetch", "WebSocket"])(
    "D4: %s is replaced by a stub that throws and records",
    (name) => {
      expect(() => probeNetwork(name)).toThrow(/forbidden/);
      expect(takeViolations()).toEqual([`${name}()`]);
    },
  );

  it("D4: the guard records an attempt even when the caller swallows the error", () => {
    try {
      probeNetwork("fetch");
    } catch {
      // the core never throws on input; a catch-all would hide the attempt
    }
    expect(takeViolations()).toEqual(["fetch()"]);
  });

  it("D4: a read from a src/ frame is refused (sync and async)", async () => {
    const release = forbidCallersMatching(/[\\/]test[\\/]support[\\/]io_probe\.ts/);
    try {
      expect(() => probeReadFile(self)).toThrow(/node:fs\.readFileSync\(\) from src\//);
      await expect(async () => probeReadFileAsync(self)).rejects.toThrow(/forbidden/);
    } finally {
      release();
    }
    expect(takeViolations().length).toBe(2);
  });

  it("D4: the same read outside src/ frames is allowed", () => {
    expect(probeReadFile(self).length).toBeGreaterThan(0);
    expect(takeViolations()).toEqual([]);
  });
});
