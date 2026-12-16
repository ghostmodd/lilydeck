/**
 * Renders every slide of a deck from a trial home into one HTML page, pictures included, so
 * that a person (or an agent with a browser) can look at what a trial produced.
 *
 *   node contact_sheet.ts <trial home> <deckId> <out.html>
 *
 * It reads the deck straight from the file store of `lilydeck-mcp` (`<home>/data/<deckId>`)
 * and renders it with the built core. COLS and SCALE change the grid.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderSlide } from "../../packages/core/dist/render.js";

const [home, deckId, out] = process.argv.slice(2);
if (home === undefined || deckId === undefined || out === undefined) {
  console.error("usage: node contact_sheet.ts <trial home> <deckId> <out.html>");
  process.exit(2);
}

const directory = join(home, "data", deckId);
const revisions = readdirSync(directory)
  .map((name) => /^deck\.(\d+)\.json$/.exec(name))
  .filter((match) => match !== null)
  .sort((a, b) => Number(b[1]) - Number(a[1]));
const latest = revisions[0];
if (latest === undefined) {
  console.error(`No deck file in ${directory}.`);
  process.exit(1);
}
const deck = JSON.parse(readFileSync(join(directory, latest[0]), "utf8")) as Parameters<
  typeof renderSlide
>[0];

const assetUrl = (id: string, meta: { type: string }) =>
  `data:${meta.type};base64,${readFileSync(join(directory, "assets", `${id}.bin`)).toString("base64")}`;

const columns = Number(process.env.COLS ?? 3);
const scale = Number(process.env.SCALE ?? 0.42);
// A point is 4/3 of a CSS pixel.
const width = deck.size.w * (4 / 3);
const height = deck.size.h * (4 / 3);
const cells = deck.slides.map((slide, index) => {
  const label = `${index + 1}. ${slide.id} · ${slide.layout ?? "no layout"}${slide.notes === undefined ? "" : " · notes"}`;
  return `<figure><div class="frame"><div class="scale">${renderSlide(deck, slide.id, { assetUrl })}</div></div><figcaption>${label}</figcaption></figure>`;
});
writeFileSync(
  out,
  `<!doctype html><meta charset="utf-8"><style>
body{margin:12px;background:#888;font:12px Arial;display:grid;grid-template-columns:repeat(${columns},${width * scale}px);gap:10px}
figure{margin:0}.frame{width:${width * scale}px;height:${height * scale}px;overflow:hidden;background:#fff}
.scale{transform:scale(${scale});transform-origin:0 0;width:${width}px;height:${height}px}
figcaption{color:#fff;padding:2px 0}</style>
${cells.join("\n")}`,
);
console.log(`${deck.slides.length} slides → ${out}`);
