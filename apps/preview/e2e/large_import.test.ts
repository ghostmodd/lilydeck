import { expect, test } from "@playwright/test";
import { handMadePptx, largePptx } from "./fixtures.ts";
import { deckInput, open, slides, start, watch } from "./support.ts";

/**
 * 12-preview-app.md, "Критерии приёмки": importing a 30 MB file does not block the
 * interface — the indicator animates and cancel works. Cancel terminates the worker
 * (S-M1): an import busy in parsing does not look at its signal.
 */
test("12 acceptance, F13, S-M1: a 30 MB import keeps the page live and cancel stops the worker", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const large = largePptx(30);
  expect(large.buffer.length).toBeGreaterThan(29 * 1024 * 1024);

  const watched = await watch(page);
  await start(page, watched);
  const worker = page.workers()[0];
  expect(worker).toBeDefined();
  const closed = new Promise<void>((resolve) => worker?.on("close", () => resolve()));

  await deckInput(page).setInputFiles(large);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // The main thread keeps painting: about a second of animation frames, then the spinner.
  const frames = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let count = 0;
        const end = performance.now() + 1000;
        const tick = (time: number): void => {
          count++;
          if (time < end) requestAnimationFrame(tick);
          else resolve(count);
        };
        requestAnimationFrame(tick);
      }),
  );
  expect(frames, "animation frames in one second of import").toBeGreaterThan(30);
  const spinner = dialog.getByRole("progressbar");
  expect(await spinner.evaluate((el) => el.getAnimations().map((a) => a.playState))).toEqual([
    "running",
  ]);
  await expect(dialog, "the import is still running").toBeVisible();

  const cancelled = Date.now();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(Date.now() - cancelled, "cancel takes effect at once").toBeLessThan(1000);
  await expect(page.getByText("Opening cancelled.")).toBeVisible();
  await closed;
  await expect(slides(page)).toHaveCount(0);

  // A new worker serves the next file.
  await open(page, handMadePptx());
  await expect(slides(page)).toHaveCount(2);
  expect(watched.violations, "no CSP violations").toEqual([]);
  // The only request after load is the script of the new worker (own origin).
  for (const url of watched.requests) expect(url).toMatch(/\/_app\/immutable\/workers\/[^/]+\.js$/);
});
