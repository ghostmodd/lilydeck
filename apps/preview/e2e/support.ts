import { expect, type Page } from "@playwright/test";
import type { FixtureFile } from "./fixtures.ts";

/**
 * The policy the static app ships in its `<meta>` tag also covers the worker only when
 * a host sends it as a header (a worker gets its policy from its own response). The
 * tests send it with the worker script, as a strict host would, so that run-time code
 * generation in the worker is caught too.
 */
const WORKER_POLICY = "default-src 'none'; script-src 'self'; connect-src 'self'";

const WORKER_LISTENER = `self.addEventListener("securitypolicyviolation", (event) =>
  console.warn("Content Security Policy violation in the worker: " +
    [event.effectiveDirective, event.blockedURI, event.sample].join(" ")));`;

export interface Watched {
  /** `securitypolicyviolation` events of the page and the workers, and policy console messages. */
  violations: string[];
  /** Requests to the network after `start`. */
  requests: string[];
}

/** Watches a page from before its first script: policy violations and network requests. */
export async function watch(page: Page): Promise<Watched> {
  const watched: Watched = { violations: [], requests: [] };
  await page.exposeFunction("__reportViolation", (text: string) => watched.violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportViolation(text: string): void })
        .__reportViolation;
      report(`page: ${event.effectiveDirective} ${event.blockedURI} ${event.sample}`);
    });
  });
  await page.route("**/_app/immutable/workers/*.js", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": WORKER_POLICY },
      // A worker has no init scripts: its listener is put in front of the bundled script.
      body: `${WORKER_LISTENER}\n${await response.text()}`,
    });
  });
  // The page's console also carries the messages of its workers.
  page.on("console", (message) => {
    if (/content security policy|unsafe-eval/i.test(message.text())) {
      watched.violations.push(`console: ${message.text()}`);
    }
  });
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) watched.requests.push(request.url());
  });
  return watched;
}

/** Loads the app and forgets the requests of the load itself. */
export async function start(page: Page, watched: Watched): Promise<void> {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  watched.requests.length = 0;
}

export const slides = (page: Page) =>
  page.getByRole("navigation", { name: "Slides" }).getByRole("button");

export const errors = (page: Page) =>
  page.getByRole("region", { name: "Diagnostics" }).getByRole("heading", { name: /^error/i });

export function deckInput(page: Page) {
  return page.locator('input[type="file"][accept*=".pptx"]');
}

/** Opens a file through the file picker and waits until the import is over without errors. */
export async function open(page: Page, file: string | FixtureFile): Promise<void> {
  await deckInput(page).setInputFiles(file);
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
  await expect(errors(page)).toHaveCount(0);
}

/** Puts a batch into the operations field and applies it. */
export async function applyOps(page: Page, batch: string): Promise<void> {
  await page.getByRole("textbox", { name: "Batch of operations, JSON" }).fill(batch);
  await page.getByRole("button", { name: "Apply" }).click();
}
