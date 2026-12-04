/**
 * D6 / 13-repo.md, "Сборка": what the built entry points contain. The package is built into a
 * temporary directory with the repository's tsdown config, and each entry is followed through
 * its relative chunk imports:
 * - `lilideck` (root) pulls in no fflate and no sax code, directly or through chunks;
 * - `lilideck/render` pulls in nothing of the import/export side: no OOXML vocabulary, no
 *   package reader or writer, no parsing libraries.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "tsdown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
let dist: string;

beforeAll(async () => {
  dist = mkdtempSync(join(tmpdir(), "lilideck-dist-"));
  await build({
    config: join(packageRoot, "tsdown.config.ts"),
    cwd: packageRoot,
    outDir: dist,
    dts: false,
    clean: false,
    logLevel: "silent",
  });
}, 120_000);

afterAll(() => rmSync(dist, { recursive: true, force: true }));

/** Entry file and every chunk reachable through relative imports, as `name → source`. */
function closure(entry: string): Map<string, string> {
  const seen = new Map<string, string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    const source = readFileSync(join(dist, file), "utf8");
    seen.set(file, source);
    for (const match of source.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) {
      queue.push(match[1] as string);
    }
  }
  return seen;
}

/** Bare specifiers a bundle imports, e.g. `zod`, `fflate`. */
function externals(files: Map<string, string>): Set<string> {
  const found = new Set<string>();
  for (const source of files.values()) {
    for (const match of source.matchAll(/(?:from|import)\s*["']([^."'][^"']*)["']/g)) {
      found.add(match[1] as string);
    }
  }
  return found;
}

/** Strings that only the import/export side or the parsing libraries contain. */
const FORBIDDEN_IN_RENDER = [
  /openxmlformats\.org/,
  /\bimportPptx\b/,
  /\bexportPptx\b/,
  /\bopenZip\b/,
  /\bwriteZip\b/,
  /\bparseXml\b/,
  /\bfflate\b/,
  /SAXParser/,
];

describe("13: built bundles", () => {
  it("D6: the root entry point follows no import to fflate or sax", () => {
    const files = closure("index.js");
    expect(files.size).toBeGreaterThan(1); // chunks were followed, not just the entry
    expect(externals(files)).toEqual(new Set(["zod"]));
    for (const [name, source] of files) {
      expect(source, name).not.toMatch(/\bfflate\b|SAXParser|\bsax\b/);
    }
  });

  it("D6: the render entry point contains no import or export code", () => {
    const files = closure("render.js");
    expect([...files.keys()]).not.toContain("import.js");
    expect([...files.keys()]).not.toContain("export.js");
    expect(externals(files).has("fflate")).toBe(false);
    for (const [name, source] of files) {
      for (const marker of FORBIDDEN_IN_RENDER)
        expect(source, `${name} ${marker}`).not.toMatch(marker);
    }
  });

  it("D6: the markers are real: the import entry point contains them", () => {
    const files = closure("import.js");
    const all = [...files.values()].join("\n");
    expect(all).toMatch(/openxmlformats\.org/);
    expect(all).toMatch(/SAXParser/);
    expect(externals(files).has("fflate")).toBe(true);
  });
});
