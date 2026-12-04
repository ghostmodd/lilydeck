/**
 * Generates the demo deck `showcase` (03-template.md, "Требования к качеству";
 * roadmap.md, stage 4) into src/semantic/fixtures/:
 *
 * - `<assetId>.png`: a self-made picture (a 600×400 gradient), passed through the gate;
 * - `showcase.context.json`: `ApplyContext.assets` with its metadata;
 * - `showcase.ops.json`: one batch, one slide per layout of release 0.1;
 * - `showcase.deck.json`: the result of `apply` on an empty deck with the built-in template.
 *
 * Run: `node scripts/gen_showcase.ts`. The test `showcase.test.ts` re-applies the batch
 * and compares; the visual pipeline may export `showcase.deck.json` with its asset.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { admitAsset } from "../src/assets/gate.ts";
import { createDeck } from "../src/create_deck.ts";
import { apply } from "../src/semantic/apply.ts";
import type { Op } from "../src/semantic/ops/schema.ts";
import { defaultTemplate } from "../src/semantic/template/default_template.ts";
import { makePng } from "../test/support/png.ts";

const outDir = new URL("../src/semantic/fixtures/", import.meta.url);

/** A deterministic RGB gradient PNG: blue to teal with a lighter band. */
function picture(width: number, height: number): Uint8Array {
  return makePng(width, height, (x, y) => {
    const t = x / (width - 1);
    const band = Math.max(0, 1 - Math.abs(y / height - 0.6) * 4) * 60;
    return [
      Math.round(37 + (20 - 37) * t + band),
      Math.round(99 + (184 - 99) * t + band),
      Math.round(235 + (166 - 235) * t),
    ];
  });
}

function ops(asset: string): Op[] {
  return [
    {
      op: "addSlide",
      layout: "title",
      slots: { title: "Итоги 2026 года", subtitle: "Отдел продаж · Москва, декабрь 2026" },
      notes: "Поприветствовать зал и назвать три главные цифры года.",
    },
    {
      op: "addSlide",
      layout: "section",
      slots: { title: "Part 1. Results", subtitle: "What changed this year and why it matters" },
    },
    {
      op: "addSlide",
      layout: "title-content",
      slots: {
        title: "Главное за год",
        body: [
          "Выручка выросла на **18%** — до 2,4 млрд ₽",
          {
            text: "Отток клиентов снизился",
            children: ["с 9,1% до 6,8%", "лучший результат за пять лет"],
          },
          "Запустили *самообслуживание* для малого бизнеса",
          "Подробности — [в годовом отчёте](https://example.com/report-2026)",
        ],
      },
      notes: "Начать с выручки, затем перейти к оттоку.",
    },
    {
      op: "addSlide",
      layout: "two-columns",
      slots: {
        title: "Before and after",
        left: ["Manual onboarding", "Two-week setup", "Support by email only"],
        right: ["Self-service onboarding", "**One-day** setup", "Chat support in 4 hours"],
      },
    },
    {
      op: "addSlide",
      layout: "image-text",
      slots: {
        title: "The new office",
        image: { asset, alt: "Abstract blue and teal gradient standing in for an office photo" },
        body: "We moved to a bigger space in the city center.\nEvery team now sits on one floor, next to the customer lounge.",
      },
    },
    {
      op: "addSlide",
      layout: "quote",
      slots: {
        quote: "Лучший способ предсказать будущее — создать его.",
        author: "Питер Друкер",
      },
    },
    {
      op: "addSlide",
      layout: "blank",
      notes: "Questions and answers.",
    },
  ];
}

const admitted = await admitAsset(picture(600, 400));
if (!admitted.ok) throw new Error(JSON.stringify(admitted.diagnostics));
const { ref, bytes } = admitted.value;
const batch = ops(ref.id);
const context = { assets: { [ref.id]: ref.meta } };
const result = apply(createDeck(), batch, { template: defaultTemplate, ...context });
if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
const noisy = result.diagnostics.filter((d) => d.severity !== "info");
if (noisy.length > 0) throw new Error(JSON.stringify(noisy));

mkdirSync(outDir, { recursive: true });
for (const stale of readdirSync(outDir)) {
  if (stale.endsWith(".png")) rmSync(new URL(stale, outDir));
}
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
writeFileSync(new URL(`${ref.id}.png`, outDir), bytes);
writeFileSync(new URL("showcase.context.json", outDir), json(context));
writeFileSync(new URL("showcase.ops.json", outDir), json(batch));
writeFileSync(new URL("showcase.deck.json", outDir), json(result.value.deck));
console.log(`showcase: ${result.value.deck.slides.length} slides, asset ${ref.id}`);
