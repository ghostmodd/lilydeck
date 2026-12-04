/**
 * Feature completeness (09-extensibility.md, "Проверка полноты"). Pure over a file
 * system view so that the rules are testable; `check_features.ts` binds it to disk.
 */

export interface FileView {
  /** Names of entries in a directory, or undefined if it does not exist. */
  list(path: string): string[] | undefined;
  /** File content, or undefined if it does not exist. */
  read(path: string): string | undefined;
  isDirectory(path: string): boolean;
}

export const REQUIRED_PARTS = [
  "schema.ts",
  "import.ts",
  "export.ts",
  "render.ts",
  "outline.ts",
] as const;

/**
 * Registry file (relative to src/) → the part it must import for every feature.
 * `index.ts` is the root entry point: it re-exports each feature's schema and element
 * type (`schema.ts`) and outline type (`outline.ts`) by hand (09, "Реестры").
 */
export const REGISTRIES = [
  { file: "features/index.ts", parts: ["schema", "outline"], prefix: "./" },
  { file: "index.ts", parts: ["schema", "outline"], prefix: "./features/" },
  { file: "import/registry.ts", parts: ["import"], prefix: "../features/" },
  { file: "export/registry.ts", parts: ["export"], prefix: "../features/" },
  { file: "render/registry.ts", parts: ["render"], prefix: "../features/" },
] as const;

/** Reference decks: `fixtures/*.deck.json`. */
export const REFERENCE_DECK = /\.deck\.json$/;

export interface CompletenessOptions {
  /** Path of packages/core/src. */
  src: string;
  /** Path of docs/spec/features. */
  specFeatures: string;
  /** Validates a reference deck; returns error messages. */
  validateDeck(json: string): string[];
}

const importPattern = (prefix: string, type: string, part: string) =>
  new RegExp(`from\\s+["']${prefix.replace(/[./]/g, "\\$&")}${type}/${part}\\.ts["']`);

export function checkFeatures(
  fs: FileView,
  options: CompletenessOptions,
): { features: string[]; problems: string[] } {
  const problems: string[] = [];
  const root = `${options.src}/features`;
  const features = (fs.list(root) ?? []).filter((name) => fs.isDirectory(`${root}/${name}`)).sort();
  if (features.length === 0) problems.push("No feature folders in src/features.");

  for (const type of features) {
    const dir = `${root}/${type}`;
    const entries = fs.list(dir) ?? [];
    for (const part of REQUIRED_PARTS) {
      if (!entries.includes(part)) problems.push(`${type}: missing ${part}.`);
    }
    if (!entries.some((e) => e.endsWith(".test.ts"))) problems.push(`${type}: no *.test.ts.`);
    if (!entries.includes("fixtures") || !fs.isDirectory(`${dir}/fixtures`)) {
      problems.push(`${type}: missing fixtures/.`);
    } else {
      const decks = (fs.list(`${dir}/fixtures`) ?? []).filter((f) => REFERENCE_DECK.test(f));
      if (decks.length === 0) problems.push(`${type}: no reference deck (fixtures/*.deck.json).`);
      for (const deck of decks) {
        for (const error of options.validateDeck(fs.read(`${dir}/fixtures/${deck}`) ?? "")) {
          problems.push(`${type}: fixtures/${deck} is not a valid deck: ${error}`);
        }
      }
    }
    for (const registry of REGISTRIES) {
      const source = fs.read(`${options.src}/${registry.file}`) ?? "";
      for (const part of registry.parts) {
        if (!importPattern(registry.prefix, type, part).test(source)) {
          problems.push(`${type}: ${part}.ts is not registered in ${registry.file}.`);
        }
      }
    }
    if (fs.read(`${options.specFeatures}/${type}.md`) === undefined) {
      problems.push(`${type}: missing docs/spec/features/${type}.md.`);
    }
  }
  return { features, problems };
}
