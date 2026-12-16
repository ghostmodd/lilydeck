/**
 * Visual regression of the render (07 "Критерии приёмки", 11-testing.md "Визуальная
 * регрессия рендера"): each slide of each reference deck is rendered in Chromium and
 * compared with a reference screenshot. Browser only.
 *
 * Tolerance is the project-wide one of the LibreOffice harness (tools/visual/visual.config,
 * TOLERANCE=0.005). References are per platform (`<name>-chromium-<platform>.png` under
 * `__screenshots__/`, committed); fonts differ between systems. The Linux references are made
 * in the pinned container of tools/browser (`pnpm test:browser:update-linux`), which CI also
 * uses. A platform without references skips with a notice locally, but FAILS in CI
 * (`CI=true`), so a clean checkout never passes by skipping. Other platforms: create
 * references with
 * `pnpm --filter lilydeck exec vitest run --project browser test/browser/render_visual.test.ts -u`
 * and review the PNGs before committing.
 */
import { commands, page, server } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { renderSlide } from "../../src/render/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import chartDeck from "../../src/features/chart/fixtures/chart.deck.json" with { type: "json" };
import imageDeck from "../../src/features/image/fixtures/image.deck.json" with { type: "json" };
import shapeDeck from "../../src/features/shape/fixtures/shape.deck.json" with { type: "json" };
import tableDeck from "../../src/features/table/fixtures/table.deck.json" with { type: "json" };
import showcaseDeck from "../../src/semantic/fixtures/showcase.deck.json" with { type: "json" };

/** Set by vitest.config.ts from the `CI` environment variable. */
declare const __REQUIRE_REFERENCES__: boolean;

const TOLERANCE = 0.005;
const SCALE = 0.5;
/** Reference directory; `commands.readFile` resolves paths from the package root. */
const FILE = "render_visual.test.ts";

/** A self-made picture with an asymmetric mark, so crops, flips and rotations show. */
function testPicture(width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d")!;
  const colors = ["#3E7CB1", "#F0B429", "#2F8132", "#BA2525"];
  colors.forEach((color, i) => {
    g.fillStyle = color;
    g.fillRect((i % 2) * (width / 2), Math.floor(i / 2) * (height / 2), width / 2, height / 2);
  });
  g.fillStyle = "#FFFFFF";
  const u = Math.min(width, height) / 8;
  g.fillRect(u, u, u, u * 5); // the stem of an "F"
  g.fillRect(u, u, u * 3, u);
  g.fillRect(u, u * 3, u * 2, u);
  return canvas.toDataURL("image/png");
}

async function hasReference(name: string): Promise<boolean> {
  if (server.config.snapshotOptions.updateSnapshot === "all") return true;
  try {
    await commands.readFile(
      `test/browser/__screenshots__/${FILE}/${name}-chromium-${server.platform}.png`,
    );
    return true;
  } catch {
    return false;
  }
}

let host: HTMLElement | undefined;
afterEach(() => host?.remove());

async function show(deck: Deck, slideId: string, assetUrl?: (id: string) => string) {
  host = document.createElement("div");
  host.style.cssText = `width:${deck.size.w * SCALE}pt;height:${deck.size.h * SCALE}pt;overflow:hidden`;
  const inner = document.createElement("div");
  inner.style.cssText = `transform:scale(${SCALE});transform-origin:0 0`;
  inner.innerHTML = renderSlide(deck, slideId, assetUrl === undefined ? {} : { assetUrl });
  host.append(inner);
  document.body.append(host);
  await Promise.all([...host.querySelectorAll("img")].map((img) => img.decode().catch(() => {})));
  await document.fonts.ready;
  return host;
}

const cases: { name: string; deck: () => Deck; images: boolean }[] = [
  { name: "shape", deck: () => structuredClone(shapeDeck) as Deck, images: false },
  { name: "image", deck: () => structuredClone(imageDeck) as Deck, images: true },
  { name: "table", deck: () => structuredClone(tableDeck) as Deck, images: false },
  { name: "chart", deck: () => structuredClone(chartDeck) as Deck, images: false },
  { name: "showcase", deck: () => structuredClone(showcaseDeck) as Deck, images: true },
  { name: "image-placeholders", deck: () => structuredClone(imageDeck) as Deck, images: false },
];

describe("07: visual regression of the render", () => {
  for (const { name, deck, images } of cases) {
    for (const slide of deck().slides) {
      const shot = `${name}-${slide.id}`;
      it(`07 criterion: reference deck ${shot} matches its screenshot`, async (ctx) => {
        if (!(await hasReference(shot))) {
          const message = `no reference screenshot for ${server.platform}; see the file header`;
          if (__REQUIRE_REFERENCES__) throw new Error(message);
          ctx.skip(message);
        }
        await page.viewport(1400, 900);
        const d = deck();
        const pictures = new Map(
          Object.entries(d.assets).map(([id, meta]) => [id, testPicture(meta.width, meta.height)]),
        );
        const element = await show(
          d,
          slide.id,
          images ? (id) => pictures.get(id) ?? "" : undefined,
        );
        await expect.element(page.elementLocator(element)).toMatchScreenshot(shot, {
          comparatorName: "pixelmatch",
          comparatorOptions: { allowedMismatchedPixelRatio: TOLERANCE },
        });
      });
    }
  }
});
