import { expect, test } from "@playwright/test";
import { handMadePptx } from "./fixtures.ts";
import { errors, open, slides, start, watch } from "./support.ts";

/**
 * 12-preview-app.md, "Критерии приёмки": open a hand-made pptx, apply the batch from
 * 04-semantic.md ("Пример"), download pptx, open the downloaded file again — without
 * errors, without network requests after load and without CSP violations.
 */

/** Number of slides the built-in batch adds (the 04 example without the chart slide, 0.1). */
const EXAMPLE_SLIDES = 2;

test("12 acceptance, F11: open hand-made pptx → apply 04 example → download pptx → open again", async ({
  page,
}, info) => {
  const watched = await watch(page);
  await start(page, watched);

  await open(page, handMadePptx());
  const imported = await slides(page).count();
  expect(imported).toBe(2);
  await expect(page.locator("nav img[src^='blob:']")).toHaveCount(1);

  await page.getByRole("button", { name: "Apply" }).click();
  await expect(errors(page)).toHaveCount(0);
  await expect(slides(page)).toHaveCount(imported + EXAMPLE_SLIDES);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "pptx" }).click();
  const saved = info.outputPath("exported.pptx");
  await (await download).saveAs(saved);
  await expect(errors(page)).toHaveCount(0);

  await open(page, saved);
  await expect(slides(page)).toHaveCount(imported + EXAMPLE_SLIDES);
  await expect(page.locator("nav img[src^='blob:']")).toHaveCount(1);

  expect(watched.requests, "no network requests after load").toEqual([]);
  expect(watched.violations, "no CSP violations").toEqual([]);
});

test("12: the selected slide is reflected in the URL hash", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Apply" }).click();
  // Applying selects the first new slide; wait for it before choosing another one.
  await expect(page).toHaveURL(/#.+$/);
  const applied = page.url();
  await slides(page).nth(1).click();
  await expect(page).not.toHaveURL(applied);
  const id = decodeURIComponent(new URL(page.url()).hash.slice(1));
  await expect(page.locator("main [data-lilideck-slide]")).toHaveAttribute(
    "data-lilideck-slide",
    id,
  );
});
