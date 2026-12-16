import { describe, expect, it } from "vitest";
import { type RenderOptions, createRenderContext } from "../../render/context.ts";
import type { Deck } from "../../schema/deck.ts";
import { checkRenderedHtml } from "../../../test/support/html_safety.ts";
import reference from "./fixtures/image.deck.json" with { type: "json" };
import { imageRenderer } from "./render.ts";
import type { ImageElement } from "./schema.ts";

const ASSET = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";
const deck = () => structuredClone(reference) as Deck;
const withUrl: RenderOptions = { assetUrl: (id) => `blob:https://host/${id}` };
const render = (element: Record<string, unknown>, options: RenderOptions = withUrl) => {
  const d = deck();
  return imageRenderer.render(
    element as unknown as ImageElement,
    createRenderContext(d, d.slides[0]!, options),
  );
};
const wrap = (html: string) => `<div>${html}</div>`;

const base = { id: "e1", type: "image", asset: ASSET, x: 10, y: 20, w: 300, h: 200 };

describe("image: render", () => {
  it("image render: wrapper with overflow hidden, img with image-orientation none", () => {
    const html = render(base);
    expect(html).toBe(
      '<div data-lilydeck-element="e1" style="position:absolute;left:10pt;top:20pt;width:300pt;height:200pt;overflow:hidden">' +
        `<img src="blob:https://host/${ASSET}" alt="" style="position:absolute;display:block;left:0%;top:0%;width:100%;height:100%;max-width:none;max-height:none;image-orientation:none">` +
        "</div>",
    );
  });

  it("image render: crop scales and shifts the picture by the visible fractions", () => {
    const html = render({ ...base, crop: { l: 0.1, t: 0.2, r: 0.3, b: 0 } });
    // width 100% / (1 − 0.1 − 0.3), left −0.1 / 0.6; height 100% / 0.8, top −0.2 / 0.8.
    expect(html).toContain("left:-16.666667%;top:-25%;width:166.666667%;height:125%");
  });

  it("image render: ellipse mask, opacity on the wrapper, alt attribute", () => {
    const html = render({ ...base, mask: "ellipse", opacity: 0.4, alt: 'A "quoted" <b>' });
    expect(html).toContain("overflow:hidden;border-radius:50%;opacity:0.4");
    expect(html).toContain('alt="A &quot;quoted&quot; &lt;b&gt;"');
  });

  it("image render: rotation and flips on the wrapper", () => {
    expect(render({ ...base, rotation: 90, flipH: true })).toContain(
      "transform:rotate(90deg) scale(-1, 1)",
    );
  });

  it("image render: a link wraps the element", () => {
    expect(render({ ...base, link: { url: "https://example.com" } })).toMatch(
      /^<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer"[^>]*><div /,
    );
    expect(render({ ...base, link: { slide: "s2" } })).toMatch(
      /^<span data-lilydeck-link-slide="s2"[^>]*><div /,
    );
  });

  it("image render: no URL draws the grey placeholder with the alt text", () => {
    const html = render({ ...base, alt: "<script>x</script>" }, {});
    expect(html).not.toContain("<img");
    expect(html).toContain('data-lilydeck-placeholder="image"');
    expect(html).toContain("background-color:#E4E7EB;border:1pt dashed #9AA5B1");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(render(base, { assetUrl: () => undefined })).toContain(">Image</div>");
  });

  it("image render: an asset outside the manifest or a bad id draws the placeholder", () => {
    for (const asset of ["0".repeat(32), "__proto__", "constructor", 5, null]) {
      const html = render({ ...base, asset });
      expect(html).not.toContain("<img");
    }
  });

  it("image render: invalid crops fall back to no crop and never throw", () => {
    for (const crop of [
      { l: 0.6, t: 0, r: 0.6, b: 0 },
      { l: -1, t: 0, r: 0, b: 0 },
      { l: "0.1", t: 0, r: 0, b: 0 },
      null,
      [0.1],
    ]) {
      const html = render({ ...base, crop });
      expect(html).toContain("left:0%;top:0%;width:100%;height:100%");
      expect(checkRenderedHtml(wrap(html)).problems).toEqual([]);
    }
  });
});
