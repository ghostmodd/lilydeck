/**
 * `pnpm visual:cases`: exports every reference deck `src/features/<feature>/fixtures/*.deck.json`
 * to `tools/visual/cases/<feature>-<name>.pptx` for the LibreOffice harness (11-testing.md).
 *
 * Assets are the image files next to the decks (`fixtures/*.png|jpeg|jpg|gif`), put through
 * the memory store. A deck whose only errors are `asset/missing` has no asset files and is
 * skipped with a notice; any other error fails the script. Stale `.pptx` cases are removed.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMemoryAssetStore } from "../src/assets/memory_store.ts";
import { exportPptx } from "../src/export/index.ts";
import type { Deck } from "../src/schema/deck.ts";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const FEATURES = join(SRC, "features");
const CASES = fileURLToPath(new URL("../../../tools/visual/cases", import.meta.url));
const DECK = /^(.+)\.deck\.json$/;
const ASSET = /\.(png|jpe?g|gif)$/i;

mkdirSync(CASES, { recursive: true });
const written = new Set<string>();
let failed = false;

/** Fixture folders that hold reference decks: one per feature, plus the semantic showcase. */
const SOURCES = [
  ...readdirSync(FEATURES)
    .sort()
    .map((feature) => ({ feature, fixtures: join(FEATURES, feature, "fixtures") })),
  { feature: "semantic", fixtures: join(SRC, "semantic", "fixtures") },
];

for (const { feature, fixtures } of SOURCES) {
  if (!existsSync(fixtures)) continue;
  const files = readdirSync(fixtures).sort();
  const store = createMemoryAssetStore();
  for (const file of files.filter((f) => ASSET.test(f))) {
    const stored = await store.put(new Uint8Array(readFileSync(join(fixtures, file))));
    if (!stored.ok) {
      console.error(`${feature}/fixtures/${file}: rejected by the asset gate`, stored.diagnostics);
      failed = true;
    }
  }
  for (const file of files) {
    const name = DECK.exec(file)?.[1];
    if (name === undefined) continue;
    const label = `${feature}/fixtures/${file}`;
    const deck = JSON.parse(readFileSync(join(fixtures, file), "utf8")) as Deck;
    const result = await exportPptx(deck, store);
    if (!result.ok) {
      const errors = result.diagnostics.filter((d) => d.severity === "error");
      if (errors.every((d) => d.code === "asset/missing")) {
        console.log(`skip  ${label}: no asset files for ${errors.length} manifest entries`);
      } else {
        console.error(`fail  ${label}:`, errors);
        failed = true;
      }
      continue;
    }
    const target = `${feature}-${name}.pptx`;
    writeFileSync(join(CASES, target), result.value);
    written.add(target);
    console.log(`wrote tools/visual/cases/${target}`);
  }
}

for (const file of readdirSync(CASES)) {
  if (file.endsWith(".pptx") && !written.has(file)) {
    rmSync(join(CASES, file));
    console.log(`removed stale tools/visual/cases/${file}`);
  }
}

if (failed) process.exitCode = 1;
