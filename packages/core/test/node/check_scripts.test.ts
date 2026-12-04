import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DIAGNOSTIC_CODES } from "../../src/diagnostics/codes.ts";
import { compareRegistries, parseDiagnosticsSpec } from "../../scripts/diagnostics_table.ts";
import { checkFeatures, type FileView } from "../../scripts/feature_completeness.ts";

const spec = readFileSync(
  new URL("../../../../docs/spec/10-diagnostics.md", import.meta.url),
  "utf8",
);

describe("10: registry matches the spec", () => {
  it("10: codes.ts equals the tables of 10-diagnostics.md", () => {
    const { codes, problems } = parseDiagnosticsSpec(spec);
    expect(problems).toEqual([]);
    expect(compareRegistries(codes, DIAGNOSTIC_CODES)).toEqual([]);
  });

  it("10: the comparison reports missing, extra and mismatched codes", () => {
    const { codes } = parseDiagnosticsSpec(spec);
    const registry: Record<string, { severity: "error" | "warning" | "info" }> = {
      ...DIAGNOSTIC_CODES,
    };
    delete registry["schema/unknown-field"];
    registry["schema/invented"] = { severity: "error" };
    registry["schema/orphan-asset"] = { severity: "error" };
    expect(compareRegistries(codes, registry)).toEqual([
      "schema/unknown-field: in 10-diagnostics.md but not in codes.ts.",
      "schema/orphan-asset: severity error in codes.ts, warning in the spec.",
      "schema/invented: in codes.ts but not in 10-diagnostics.md.",
    ]);
  });
});

/** In-memory file system for the completeness rules. */
function memoryFs(files: Record<string, string>): FileView {
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  return {
    list: (path) =>
      dirs.has(path)
        ? [
            ...new Set(
              [...dirs, ...Object.keys(files)]
                .filter((p) => p.startsWith(`${path}/`))
                .map((p) => p.slice(path.length + 1).split("/")[0]!),
            ),
          ]
        : undefined,
    read: (path) => files[path],
    isDirectory: (path) => dirs.has(path),
  };
}

const complete: Record<string, string> = {
  "src/features/box/schema.ts": "",
  "src/features/box/import.ts": "",
  "src/features/box/export.ts": "",
  "src/features/box/render.ts": "",
  "src/features/box/outline.ts": "",
  "src/features/box/box.test.ts": "",
  "src/features/box/fixtures/box.deck.json": "{}",
  "src/features/index.ts":
    'import { a } from "./box/schema.ts";\nimport { b } from "./box/outline.ts";',
  "src/import/registry.ts": 'import { boxImporter } from "../features/box/import.ts";',
  "src/export/registry.ts": 'import { boxExporter } from "../features/box/export.ts";',
  "src/render/registry.ts": 'import { boxRenderer } from "../features/box/render.ts";',
  "src/index.ts":
    'export { BoxSchema } from "./features/box/schema.ts";\nexport type { BoxOutline } from "./features/box/outline.ts";',
  "spec/box.md": "#",
};
const options = { src: "src", specFeatures: "spec", validateDeck: () => [] };

describe("09: completeness check", () => {
  it("09: a complete, registered feature passes", () => {
    expect(checkFeatures(memoryFs(complete), options)).toEqual({ features: ["box"], problems: [] });
  });

  it.each([
    ["src/features/box/render.ts", "box: missing render.ts."],
    ["src/features/box/box.test.ts", "box: no *.test.ts."],
    ["src/features/box/fixtures/box.deck.json", "box: missing fixtures/."],
    ["spec/box.md", "box: missing docs/spec/features/box.md."],
  ])("09: removing %s fails with %s", (file, problem) => {
    const files = { ...complete };
    delete files[file];
    expect(checkFeatures(memoryFs(files), options).problems).toContain(problem);
  });

  it("09: a missing registry line fails", () => {
    const files = { ...complete, "src/export/registry.ts": "export const EXPORTERS = {};" };
    expect(checkFeatures(memoryFs(files), options).problems).toEqual([
      "box: export.ts is not registered in export/registry.ts.",
    ]);
  });

  it("CR11: a feature without root exports in index.ts fails", () => {
    const files = { ...complete, "src/index.ts": 'export { validate } from "./validate.ts";' };
    expect(checkFeatures(memoryFs(files), options).problems).toEqual([
      "box: schema.ts is not registered in index.ts.",
      "box: outline.ts is not registered in index.ts.",
    ]);
  });

  it("09: an invalid reference deck fails", () => {
    const problems = checkFeatures(memoryFs(complete), {
      ...options,
      validateDeck: () => ["bad"],
    }).problems;
    expect(problems).toEqual(["box: fixtures/box.deck.json is not a valid deck: bad"]);
  });
});
