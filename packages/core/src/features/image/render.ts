import {
  opacity,
  record,
  type FeatureRenderer,
  type Html,
  type RenderContext,
} from "../../render/contract.ts";
import { IMAGE_PLACEHOLDER, type ImageElement } from "./schema.ts";

type Loose = Readonly<Record<string, unknown>>;

interface Crop {
  l: number;
  t: number;
  r: number;
  b: number;
}
const NO_CROP: Crop = { l: 0, t: 0, r: 0, b: 0 };

/** The crop if every fraction is in [0, 1) and `l + r < 1`, `t + b < 1`; otherwise none. */
function crop(value: unknown): Crop {
  const source = record(value);
  if (source === undefined) return NO_CROP;
  const parsed = { l: source.l, t: source.t, r: source.r, b: source.b };
  const fractions = Object.values(parsed);
  const valid = fractions.every(
    (f) => typeof f === "number" && Number.isFinite(f) && f >= 0 && f < 1,
  );
  if (!valid) return NO_CROP;
  const c = parsed as Crop;
  return c.l + c.r < 1 && c.t + c.b < 1 ? c : NO_CROP;
}

function picture(url: string, image: Loose, context: RenderContext): Html {
  const { l, t, r, b } = crop(image.crop);
  const visibleW = 1 - l - r;
  const visibleH = 1 - t - b;
  const percent = (value: number) => `${context.number(value * 100)}%`;
  return context.element("img", {
    src: url,
    alt: typeof image.alt === "string" ? image.alt : "",
    style: {
      position: "absolute",
      display: "block",
      left: percent(-l / visibleW),
      top: percent(-t / visibleH),
      width: percent(1 / visibleW),
      height: percent(1 / visibleH),
      "max-width": "none",
      "max-height": "none",
      "image-orientation": "none",
    },
  });
}

function placeholder(image: Loose, context: RenderContext): Html {
  const label =
    typeof image.alt === "string" && image.alt !== "" ? image.alt : IMAGE_PLACEHOLDER.label;
  return context.element(
    "div",
    {
      "data-lilydeck-placeholder": "image",
      style: {
        position: "absolute",
        left: "0",
        top: "0",
        width: "100%",
        height: "100%",
        "box-sizing": "border-box",
        "background-color": IMAGE_PLACEHOLDER.fill,
        border: `1pt dashed ${IMAGE_PLACEHOLDER.stroke}`,
        display: "flex",
        "align-items": "center",
        "justify-content": "center",
        overflow: "hidden",
        "text-align": "center",
        "font-family": context.fontFamily(IMAGE_PLACEHOLDER.font),
        "font-size": `${context.number(IMAGE_PLACEHOLDER.size)}pt`,
        color: IMAGE_PLACEHOLDER.text,
      },
    },
    [context.escapeText(label)],
  );
}

/** features/image.md, "Рендер". */
export const imageRenderer: FeatureRenderer<ImageElement> = {
  render(element, context) {
    const image = element as unknown as Loose;
    const url = context.assetUrl(image.asset);
    const alpha = opacity(image.opacity);
    const block = context.box(
      element,
      {
        overflow: "hidden",
        "border-radius": image.mask === "ellipse" ? "50%" : undefined,
        opacity: alpha < 1 ? alpha : undefined,
      },
      [url === undefined ? placeholder(image, context) : picture(url, image, context)],
    );
    return context.link(image.link, [block]);
  },
};
