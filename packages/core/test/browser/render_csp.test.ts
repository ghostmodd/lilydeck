/**
 * 07 "Критерии приёмки": inserting the output into a page with a strict Content Security
 * Policy (no `unsafe-inline` for scripts) causes no violations. Browser only.
 *
 * The page is an iframe whose policy is set by a `<meta>` tag: scripts are fully
 * disallowed, inline `style` attributes are allowed (the render uses only those), images
 * only from `blob:` and `data:`. Any inline handler that tried to run would raise a
 * `securitypolicyviolation` event; a positive control proves the harness sees them.
 */
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { renderSlide } from "../../src/render/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import imageDeck from "../../src/features/image/fixtures/image.deck.json" with { type: "json" };
import shapeDeck from "../../src/features/shape/fixtures/shape.deck.json" with { type: "json" };
import { arbDeck } from "../support/arbitraries.ts";
import { arbBrokenDeck, arbHostileDeck, slideIds } from "../support/hostile.ts";

const POLICY =
  "default-src 'none'; script-src 'none'; style-src-attr 'unsafe-inline'; img-src blob: data:";
/** A 1×1 transparent GIF. */
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

let frame: HTMLIFrameElement | undefined;
afterEach(() => frame?.remove());

async function strictPage(): Promise<{ doc: Document; violations: string[] }> {
  frame = document.createElement("iframe");
  frame.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"></head><body></body></html>`;
  const loaded = new Promise((resolve) => frame!.addEventListener("load", resolve, { once: true }));
  document.body.append(frame);
  await loaded;
  const doc = frame.contentDocument!;
  const violations: string[] = [];
  doc.addEventListener("securitypolicyviolation", (e) =>
    violations.push(`${e.violatedDirective}: ${e.sample}`),
  );
  return { doc, violations };
}

/** Inserts markup and waits for image loads and errors to settle. */
async function insert(doc: Document, html: string): Promise<void> {
  doc.body.innerHTML = html;
  await Promise.all(
    [...doc.images].map((img) =>
      img.complete
        ? undefined
        : new Promise((resolve) => {
            img.addEventListener("load", resolve, { once: true });
            img.addEventListener("error", resolve, { once: true });
          }),
    ),
  );
  await new Promise((r) => setTimeout(r, 150));
}

const decks = () => [structuredClone(shapeDeck) as Deck, structuredClone(imageDeck) as Deck];

describe("07: output under a strict CSP", () => {
  it("07 CSP harness: an inline handler is reported (positive control)", async () => {
    const { doc, violations } = await strictPage();
    await insert(doc, `<img src="blob:null/missing" onerror="document.title='x'">`);
    expect(violations.length).toBeGreaterThan(0);
    expect(doc.title).toBe("");
  });

  it("07 criterion: inserting reference renders into a strict-CSP page causes no violations", async () => {
    const { doc, violations } = await strictPage();
    for (const deck of decks()) {
      for (const slide of deck.slides) {
        await insert(doc, renderSlide(deck, slide.id));
        await insert(doc, renderSlide(deck, slide.id, { assetUrl: () => PIXEL }));
      }
    }
    expect(violations).toEqual([]);
  });

  it("07 criterion: hostile and broken decks cause no violations either", async () => {
    const { doc, violations } = await strictPage();
    const samples = fc.sample(
      fc.oneof(
        arbHostileDeck(arbDeck({ maxSlides: 2, maxElements: 6 })),
        arbBrokenDeck(arbHostileDeck(arbDeck({ maxSlides: 2, maxElements: 6 }))),
      ),
      { numRuns: 25, seed: 42 },
    );
    for (const deck of samples) {
      for (const id of slideIds(deck)) {
        await insert(doc, renderSlide(deck, id, { assetUrl: () => PIXEL }));
      }
    }
    expect(violations).toEqual([]);
  });
});
