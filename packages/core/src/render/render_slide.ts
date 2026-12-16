import { z } from "zod";
import type { AssetMeta } from "../schema/asset.ts";
import type { Deck, Slide } from "../schema/deck.ts";
import { callback, requireOptions } from "../schema/options.ts";
import type { Html } from "./contract.ts";
import { type RenderOptions, createRenderContext } from "./context.ts";
import { record } from "./read.ts";
import { type HtmlContent, element } from "./html.ts";
import { RENDERERS } from "./registry.ts";
import { IMAGE_PLACEHOLDER } from "../features/image/schema.ts";

/**
 * `RenderOptions` checked like any options (`schema/options.ts`). `renderSlide` has no
 * `Result`, so a problem is a `TypeError`.
 */
const RenderOptionsSchema = z.strictObject({
  assetUrl: callback<(id: string, meta: AssetMeta) => string | undefined>().optional(),
});

type AnyRenderer = { render(element: unknown, context: unknown): Html };

/**
 * One slide as an HTML string (07-render.md). Pure and synchronous; reads only the
 * canonical deck. The deck is untrusted: values of a wrong type are replaced as 07 says,
 * elements of an unknown type are skipped, and nothing from the deck becomes markup.
 *
 * `options.assetUrl` is a host callback: called synchronously with the id and manifest
 * entry of an asset the slide uses; a result that is not an allowed URL (07) draws the
 * placeholder, and an exception propagates (a host bug).
 *
 * @throws TypeError when `options` is neither `undefined` nor an object, has an unknown
 *   key, or a field of the wrong type (a caller bug; this function has no `Result`).
 * @throws RangeError when the deck has no slide with this id (a caller bug).
 */
export function renderSlide(deck: Deck, slideId: string, options?: RenderOptions): string {
  const { assetUrl } = requireOptions("renderSlide", RenderOptionsSchema, options);
  const source = record(deck);
  const slides = source !== undefined && Array.isArray(source.slides) ? source.slides : [];
  const slide = slides.find((s) => typeof slideId === "string" && record(s)?.id === slideId) as
    Slide | undefined;
  if (source === undefined || slide === undefined) {
    const shown = typeof slideId === "string" ? JSON.stringify(slideId) : typeof slideId;
    throw new RangeError(`renderSlide: the deck has no slide ${shown}`);
  }
  const context = createRenderContext(
    source as Deck,
    slide,
    assetUrl === undefined ? {} : { assetUrl },
  );
  const size = record(source.size) ?? {};
  const background = record(slide.background);
  const elements = Array.isArray(slide.elements) ? (slide.elements as unknown[]) : [];

  const children: HtmlContent[] = [];
  if (background !== undefined && background.image !== undefined) {
    children.push(backgroundImage(context.assetUrl(background.image), context));
  }
  for (const item of elements) {
    const type = record(item)?.type;
    if (typeof type !== "string" || !Object.hasOwn(RENDERERS, type)) continue;
    const renderer = RENDERERS[type as keyof typeof RENDERERS] as AnyRenderer;
    children.push(renderer.render(item, context));
  }

  return element(
    "div",
    {
      class: "lilydeck-slide",
      "data-lilydeck-slide": slideId,
      style: {
        position: "relative",
        width: `${context.number(size.w)}pt`,
        height: `${context.number(size.h)}pt`,
        overflow: "hidden",
        "background-color":
          background !== undefined && background.color !== undefined
            ? context.color(background.color)
            : undefined,
      },
    },
    children,
  );
}

const FULL_SLIDE = {
  position: "absolute",
  left: "0",
  top: "0",
  width: "100%",
  height: "100%",
} as const;

/** 07: the background picture is the first child, stretched over the slide. */
function backgroundImage(
  url: string | undefined,
  context: ReturnType<typeof createRenderContext>,
): Html {
  if (url === undefined) {
    return context.element("div", {
      "data-lilydeck-placeholder": "background",
      style: { ...FULL_SLIDE, "background-color": IMAGE_PLACEHOLDER.fill },
    });
  }
  return context.element("img", {
    src: url,
    alt: "",
    style: { ...FULL_SLIDE, display: "block", "image-orientation": "none" },
  });
}
