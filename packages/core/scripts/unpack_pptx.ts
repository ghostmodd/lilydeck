/**
 * `pnpm unpack <file.pptx> [out-dir]`: imports a pptx and writes the deck and its assets to disk.
 *
 *   <out-dir>/deck.json            the deck in normal form
 *   <out-dir>/assets/<id>.<ext>    bytes of every manifest entry, as cleaned by the asset gate
 *
 * The gate is idempotent, so putting these files back into any store gives the same ids
 * (02-assets.md). Files up to 300 MiB are accepted. The default out-dir is the pptx path without its extension. A non-empty
 * out-dir is refused. Diagnostics go to stderr; an import error exits with code 1.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import { importPptx } from "../src/import/index.ts";
import type { Diagnostic } from "../src/diagnostics/types.ts";

const EXTENSION = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif" } as const;

/** Local files are trusted here: room for large decks instead of the 50 MiB default. */
const MIB = 1024 * 1024;
const LIMITS = { maxFileBytes: 300 * MIB, maxTotalUncompressedBytes: 300 * MIB };

const [input, output] = process.argv.slice(2);
if (input === undefined) {
  console.error("usage: pnpm unpack <file.pptx> [out-dir]");
  process.exit(2);
}
const source = resolve(process.env.INIT_CWD ?? process.cwd(), input);
const { dir, name } = parse(source);
const target = resolve(process.env.INIT_CWD ?? process.cwd(), output ?? join(dir, name));

if (existsSync(target) && readdirSync(target).length > 0) {
  console.error(`${target} is not empty`);
  process.exit(1);
}

const format = (d: Diagnostic): string =>
  `${d.severity.padEnd(7)} ${d.code}${d.path === undefined ? "" : ` ${d.path}`}: ${d.message}`;

const result = await importPptx(new Uint8Array(readFileSync(source)), { limits: LIMITS });
for (const d of result.diagnostics) console.error(format(d));
if (!result.ok) process.exit(1);

const { deck, store } = result.value;
mkdirSync(join(target, "assets"), { recursive: true });
writeFileSync(join(target, "deck.json"), `${JSON.stringify(deck, null, 2)}\n`);
for (const [id, meta] of Object.entries(deck.assets)) {
  const bytes = await store.get(id);
  if (bytes === undefined) throw new Error(`asset ${id} is in the manifest but not in the store`);
  writeFileSync(join(target, "assets", `${id}.${EXTENSION[meta.type]}`), bytes);
}

console.log(
  `wrote ${target}: ${deck.slides.length} slides, ${Object.keys(deck.assets).length} assets`,
);
