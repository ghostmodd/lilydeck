/**
 * 14-mcp.md, "Критерии приёмки": every code of the `mcp/` registry is produced by a real
 * tool call in some test.
 *
 * The scan reads the test sources and collects the codes that are the last argument of an
 * `expectError(outcome, "mcp/<name>")` call, or the argument of an explicit
 * `.code).toBe("mcp/<name>")` assertion (`.not.toBe` does not count: it asserts a code is
 * absent). It guarantees that a test names each code in an
 * assertion about a tool result. It does not guarantee that the call really goes through
 * the tool the code belongs to, that the assertion is reachable, or that it runs: a code
 * mentioned in a dead branch counts. The registry-versus-spec table is `errors.test.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MCP_ERROR_CODES } from "../src/errors.ts";

const testRoot = fileURLToPath(new URL(".", import.meta.url));
const self = fileURLToPath(import.meta.url);

function testFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === "fixtures" ? [] : testFiles(path);
    return path.endsWith(".test.ts") && path !== self ? [path] : [];
  });
}

/** The text of the call whose `(` is at `open`, up to the matching `)`; strings are skipped. */
function callText(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const char = source[i]!;
    if (char === '"' || char === "'" || char === "`") {
      for (i++; i < source.length && source[i] !== char; i++) if (source[i] === "\\") i++;
    } else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

/** Codes asserted in one source text. */
function assertedCodes(source: string): Set<string> {
  const found = new Set<string>();
  for (const match of source.matchAll(/expectError\(/g)) {
    const call = callText(source, match.index + match[0].length - 1);
    const code = /,\s*"(mcp\/[a-z-]+)"\s*,?\s*\)$/.exec(call)?.[1];
    if (code !== undefined) found.add(code);
  }
  for (const match of source.matchAll(/\.code\)\.toBe\("(mcp\/[a-z-]+)"\)/g)) {
    found.add(match[1]!);
  }
  return found;
}

describe("error code coverage", () => {
  const asserted = new Map<string, string[]>();
  for (const file of testFiles(testRoot)) {
    for (const code of assertedCodes(readFileSync(file, "utf8"))) {
      asserted.set(code, [...(asserted.get(code) ?? []), relative(testRoot, file)]);
    }
  }

  it.each(Object.keys(MCP_ERROR_CODES))("%s is asserted through a tool call", (code) => {
    expect(asserted.get(code), `no test asserts ${code}`).toBeDefined();
  });

  it("the scan finds the calls it is meant to find", () => {
    expect(
      assertedCodes(
        'expectError(await s.call("x", { a: (1) }),\n  "mcp/forbidden",\n);\nexpect(e.code).toBe("mcp/cancelled");\nexpectError(o, code);\nexpect(e.code).not.toBe("mcp/unsupported");',
      ),
    ).toEqual(new Set(["mcp/forbidden", "mcp/cancelled"]));
  });
});
