import { expect, test, type Page } from "@playwright/test";
import { handMadePptx, hostileOps, hostilePptx, picture, referenceDecks } from "./fixtures.ts";
import { applyOps, deckInput, errors, open, slides, start, watch } from "./support.ts";

/**
 * 12-preview-app.md, "Критерии приёмки": no content security policy violations on the
 * reference decks and on a deck of hostile strings; 08-security.md: Zod runs `jitless`,
 * so neither the page nor the worker ever tries to evaluate generated code.
 */

/** Markup that would mean a string of the deck became code. */
const INJECTED = [
  "script",
  "iframe",
  "object",
  "embed",
  "[onerror]",
  "[onload]",
  "[onclick]",
  '[href^="javascript:" i]',
  '[src^="javascript:" i]',
].join(", ");

async function expectNoInjection(page: Page): Promise<void> {
  await expect(page.locator("main, nav").locator(INJECTED)).toHaveCount(0);
}

test.beforeEach(({ page }) => {
  page.on("dialog", (dialog) => {
    throw new Error(`A dialog was opened: ${dialog.message()}`);
  });
});

test("D3/V11: Zod is jitless in the page and in the worker, and the watch sees violations", async ({
  page,
}) => {
  const watched = await watch(page);
  await start(page, watched);
  const jitless = () =>
    (globalThis as { __zod_globalConfig?: { jitless?: boolean } }).__zod_globalConfig?.jitless;
  expect(await page.evaluate(jitless)).toBe(true);
  const [worker] = page.workers();
  expect(await worker?.evaluate(jitless)).toBe(true);
  expect(watched.violations, "no violation on load").toEqual([]);

  // Control: code generation outside an evaluation call is refused and reported, both in
  // the page (event) and in the worker (its policy header and listener, see support.ts).
  const generate = () =>
    setTimeout(() => {
      try {
        new Function("return 1")();
      } catch {
        // Refused, as the policy says.
      }
    });
  await page.evaluate(generate);
  await worker?.evaluate(generate);
  await expect.poll(() => watched.violations.join("\n")).toMatch(/^page: script-src eval/m);
  await expect
    .poll(() => watched.violations.join("\n"))
    .toMatch(/violation in the worker: script-src eval/);
});

test("12 acceptance, F13: no CSP violation on every reference deck and on every action", async ({
  page,
}) => {
  const watched = await watch(page);
  await start(page, watched);

  for (const deck of referenceDecks()) {
    await test.step(deck.name, async () => {
      await open(page, deck);
      expect(await slides(page).count()).toBeGreaterThan(0);
      await slides(page).last().click();
      await expectNoInjection(page);
    });
  }

  await open(page, handMadePptx());
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(errors(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.locator('input[type="file"][accept^="image/"]').setInputFiles(picture());
  await expect(page.getByRole("region", { name: "Images" }).locator("img")).toHaveCount(1);
  await page.getByRole("tab", { name: "Deck (outline)" }).click();
  for (const name of ["pptx", ".lilideck", "deck.json"]) {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    await download;
  }
  await page.getByRole("button", { name: "New deck" }).click();
  await expect(slides(page)).toHaveCount(0);

  expect(watched.requests, "no network requests after load").toEqual([]);
  expect(watched.violations, "no CSP violations").toEqual([]);
});

test("12 acceptance, F13: no CSP violation and no injected markup on hostile strings", async ({
  page,
}) => {
  const watched = await watch(page);
  await start(page, watched);

  const hostile = hostilePptx();
  await deckInput(page).setInputFiles(hostile);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const imported = await slides(page).count();
  expect(imported).toBeGreaterThan(0);
  await expectNoInjection(page);

  await applyOps(page, hostileOps());
  await expect(errors(page)).toHaveCount(0);
  await expect(slides(page)).toHaveCount(imported + (JSON.parse(hostileOps()) as unknown[]).length);
  for (let i = 0; i < (await slides(page).count()); i += 7) await slides(page).nth(i).click();
  await expectNoInjection(page);

  expect(watched.requests, "no network requests after load").toEqual([]);
  expect(watched.violations, "no CSP violations").toEqual([]);
});
