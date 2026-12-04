import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Deck } from "../schema/deck.ts";
import imageDeck from "../features/image/fixtures/image.deck.json" with { type: "json" };
import shapeDeck from "../features/shape/fixtures/shape.deck.json" with { type: "json" };
import { arbDeck } from "../../test/support/arbitraries.ts";
import { arbBrokenDeck, arbHostileDeck, slideIds } from "../../test/support/hostile.ts";
import { checkRenderedHtml } from "../../test/support/html_safety.ts";
import { canonicalExampleDeck } from "../../test/support/spec_examples.ts";
import { finite, opacity, record } from "./contract.ts";
import { createRenderContext } from "./context.ts";
import { renderSlide } from "./index.ts";

const shapes = () => structuredClone(shapeDeck) as Deck;
const images = () => structuredClone(imageDeck) as Deck;
const blobUrl = (id: string) => `blob:https://host.example/${id}`;

/** Every slide of the reference decks, with and without asset URLs. */
function referenceRender(): string {
  const decks = [shapes(), images(), canonicalExampleDeck()];
  const parts: string[] = [];
  for (const deck of decks) {
    for (const slide of deck.slides) {
      parts.push(renderSlide(deck, slide.id));
      parts.push(renderSlide(deck, slide.id, { assetUrl: blobUrl }));
    }
  }
  return parts.join("\n");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Pinned hash of `referenceRender()`. The same test runs in the node and browser
 * projects, so both must produce this exact string. A deliberate change of the output
 * updates the constant.
 */
const REFERENCE_HASH = "8d5ae37693112c9a26c773ca21c5fa3a0f56c4c8f352142f50c1e8459ff4adb9";

describe("07: renderSlide", () => {
  it("07 criterion: renderSlide returns the same string in Node and in the browser", async () => {
    expect(await sha256(referenceRender())).toBe(REFERENCE_HASH);
  });

  it("07 API: pure and deterministic", () => {
    expect(referenceRender()).toBe(referenceRender());
  });

  it("07 API: an unknown slide id throws RangeError", () => {
    expect(() => renderSlide(shapes(), "s99")).toThrow(RangeError);
    expect(() => renderSlide({} as Deck, "s1")).toThrow(RangeError);
    expect(() => renderSlide(null as unknown as Deck, "s1")).toThrow(RangeError);
  });

  it("07 structure: root box in points with the background color", () => {
    const html = renderSlide(shapes(), "s1");
    expect(html).toMatch(
      /^<div class="lilideck-slide" data-lilideck-slide="s1" style="position:relative;width:960pt;height:540pt;overflow:hidden;background-color:#FFFFFF">/,
    );
    expect(html.endsWith("</div>")).toBe(true);
  });

  it("07 structure: elements in array order, absolutely positioned, no z-index", () => {
    const html = renderSlide(shapes(), "s1");
    const ids = [...html.matchAll(/data-lilideck-element="(e\d+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(["e1", "e2", "e3", "e4"]);
    expect(html).toContain(
      '<div data-lilideck-element="e1" style="position:absolute;left:48pt;top:40pt;width:864pt;height:64pt">',
    );
    expect(html).not.toMatch(/z-index/);
    expect(html).not.toMatch(/<style|<script/i);
  });

  it("07 structure: rotation and flips are rotate() scale() around the center", () => {
    const html = renderSlide(shapes(), "s1");
    expect(html).toContain("transform:rotate(30deg) scale(-1, 1)");
    expect(html).toContain("transform:rotate(315.5deg) scale(1, -1)");
  });

  it("07 structure: the background picture is the first child of the root", () => {
    const html = renderSlide(images(), "s1", { assetUrl: blobUrl });
    expect(html).toMatch(
      /^<div class="lilideck-slide"[^>]*><img src="blob:https:\/\/host\.example\/3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d" alt="" style="position:absolute;left:0;top:0;width:100%;height:100%;display:block;image-orientation:none">/,
    );
  });

  it("07 links: url → <a target=_blank rel=noopener noreferrer>, slide → data attribute", () => {
    const html = renderSlide(shapes(), "s1");
    expect(html).toContain(
      '<a href="https://example.com/report" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:none">',
    );
    expect(html).toContain('<span data-lilideck-link-slide="s2" style="cursor:pointer">');
  });

  it("07 links: the scheme is re-checked; a forbidden one leaves plain text", () => {
    const deck = shapes();
    const run = { text: "x", font: "Arial", size: 12, color: "#000000" };
    deck.slides[0]!.elements = [
      {
        id: "e9",
        type: "shape",
        geometry: "rect",
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        text: {
          paragraphs: [
            { runs: [{ ...run, link: { url: "javascript:alert(1)" } }] },
            { runs: [{ ...run, link: { url: " https://x" } }] },
            { runs: [{ ...run, link: { slide: "s1<script>" } }] },
          ],
        },
      },
    ];
    const html = renderSlide(deck, "s1");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("data-lilideck-link-slide");
    expect(checkRenderedHtml(html).problems).toEqual([]);
  });

  it("07 safety: assetUrl results are accepted only with allowed schemes", () => {
    const allowed = [
      "blob:https://host/x",
      "https://cdn/x.png",
      "HTTP://cdn/x.png",
      "data:image/png;base64,AAAA",
      "data:image/jpeg,AAAA",
      "data:image/gif;base64,AAAA",
    ];
    const refused = [
      "javascript:alert(1)",
      "data:text/html,<script>",
      "data:image/svg+xml,<svg onload=alert(1)>",
      " https://x",
      "file:///etc/passwd",
      "//evil.example/x",
    ];
    for (const url of allowed) {
      expect(renderSlide(images(), "s1", { assetUrl: () => url })).toContain(`src="${url}"`);
    }
    for (const url of refused) {
      const html = renderSlide(images(), "s1", { assetUrl: () => url });
      expect(html).not.toContain("src=");
      expect(html).toContain('data-lilideck-placeholder="image"');
    }
  });

  it("07 criterion: without assetUrl placeholders are drawn and nothing is fetched", () => {
    const html = renderSlide(images(), "s1");
    const report = checkRenderedHtml(html);
    expect(report.problems).toEqual([]);
    expect(report.sources).toEqual([]);
    expect(report.tags.get("img")).toBeUndefined();
    expect(html.match(/data-lilideck-placeholder="image"/g)).toHaveLength(3);
    expect(html).toContain('data-lilideck-placeholder="background"');
    expect(html).toContain("Team at the conference");
  });

  it("07 safety: every <img> has image-orientation: none", () => {
    const html = renderSlide(images(), "s1", { assetUrl: blobUrl });
    const imgs = html.match(/<img [^>]*>/g) ?? [];
    expect(imgs).toHaveLength(4);
    for (const img of imgs) expect(img).toContain("image-orientation:none");
  });

  it("07 safety: colors and fonts are re-checked and replaced", () => {
    const deck = shapes();
    const shape = deck.slides[0]!.elements[1] as unknown as Record<string, unknown>;
    shape.fill = { color: "red;background:url(x)" };
    const paragraph = (shape.text as { paragraphs: { runs: Record<string, unknown>[] }[] })
      .paragraphs[0]!;
    paragraph.runs[0]!.font = "Arial'; x: url(y)";
    paragraph.runs[0]!.color = { r: 1 };
    const html = renderSlide(deck, "s1");
    expect(html).toContain('fill="#000000"');
    expect(html).toContain("font-family:&#39;Arial&#39;, &#39;Liberation Sans&#39;");
    expect(html).toContain("color:#000000");
    expect(checkRenderedHtml(html).problems).toEqual([]);
  });

  it("07 safety: elements of an unknown type are skipped", () => {
    const deck = shapes();
    deck.slides[0]!.elements.unshift({
      type: "script",
      id: "e0",
    } as unknown as Deck["slides"][number]["elements"][number]);
    deck.slides[0]!.elements.unshift({ type: "__proto__" } as never, null as never);
    const html = renderSlide(deck, "s1");
    expect(html).not.toContain('"e0"');
    expect(checkRenderedHtml(html).problems).toEqual([]);
  });

  it("07 safety: hostile strings stay text (quick property run)", () => {
    fc.assert(
      fc.property(arbHostileDeck(arbDeck({ maxSlides: 2, maxElements: 4 })), (deck) => {
        for (const id of slideIds(deck)) {
          const report = checkRenderedHtml(renderSlide(deck, id, { assetUrl: blobUrl }));
          expect(report.problems).toEqual([]);
        }
      }),
      { numRuns: 30, seed: 7 },
    );
  });

  it("07 safety: broken types never throw and stay safe (quick property run)", () => {
    fc.assert(
      fc.property(arbBrokenDeck(arbDeck({ maxSlides: 2, maxElements: 4 })), (deck) => {
        for (const id of slideIds(deck)) {
          const report = checkRenderedHtml(renderSlide(deck, id, { assetUrl: blobUrl }));
          expect(report.problems).toEqual([]);
        }
      }),
      { numRuns: 30, seed: 7 },
    );
  });

  it("CR7: the readers of untrusted values are shared through render/contract.ts", () => {
    expect(record({ a: 1 })).toEqual({ a: 1 });
    expect([record(null), record([]), record("x")]).toEqual([undefined, undefined, undefined]);
    expect([finite(2.5), finite(Number.NaN), finite("3"), finite(Infinity)]).toEqual([
      2.5, 0, 0, 0,
    ]);
    expect([opacity(undefined), opacity(0.4), opacity(7), opacity(-1), opacity("x")]).toEqual([
      1, 0.4, 1, 0, 0,
    ]);
  });

  it("CR13: RenderContext has no escapeAttribute (attribute values are escaped by element)", () => {
    const deck = shapes();
    const context = createRenderContext(deck, deck.slides[0] as Deck["slides"][number], {});
    expect("escapeAttribute" in context).toBe(false);
  });
});
