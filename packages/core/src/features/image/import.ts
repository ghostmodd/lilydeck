/**
 * `image` importer (features/image.md, "Импорт"): `p:pic`, and `p:sp` without text whose
 * fill is a picture. Pictures pass the asset gate through the context; a picture that
 * cannot be used becomes the placeholder shape.
 */
import { percentageToFraction } from "../../internal/units.ts";
import { attr, child, elements, is, type XmlNode } from "../../internal/xml/index.ts";
import { PRECISION } from "../../schema/limits.ts";
import type { NewElement } from "../index.ts";
import {
  NS,
  STRING_RULES,
  cleanString,
  geometryOf,
  hasText,
  intAttr,
  nonVisual,
  nonVisualProps,
  type FeatureImporter,
  type ImportContext,
  type PlacedBox,
} from "../../import/contract.ts";
import { IMAGE_PLACEHOLDER, type ImageElement } from "./schema.ts";

type NewImage = Omit<ImageElement, "id">;

const MEDIA = ["videoFile", "audioFile", "quickTimeFile", "audioCd", "wavAudioFile"];
/** Children of `a:blip` that do not change the picture. */
const NEUTRAL_BLIP = ["alphaModFix", "extLst"];

export const imageImporter: FeatureImporter = {
  matches(node) {
    if (is(node, NS.p, "pic")) return true;
    return is(node, NS.p, "sp") && pictureFill(node) !== undefined && !hasText(node);
  },

  async read(node, context) {
    const report = (
      code: Parameters<ImportContext["diagnostics"]["add"]>[0],
      message: string,
      data?: Record<string, unknown>,
    ) => context.diagnostics.add(code, message, data === undefined ? {} : { data });
    const picture = is(node, NS.p, "pic");
    if (picture && isMedia(node))
      report("import/media-dropped", "Video or audio dropped; the poster frame is kept.");
    const blipFill = picture ? child(node, NS.p, "blipFill") : pictureFill(node);
    const blip = blipFill === undefined ? undefined : child(blipFill, NS.a, "blip");
    const embed = blip === undefined ? undefined : attr(blip, "embed", NS.r);
    const linked = blip === undefined ? undefined : attr(blip, "link", NS.r);
    if ((embed === undefined || embed === "") && linked !== undefined && linked !== "") {
      report("import/external-link-dropped", "Picture linked from outside the file dropped.");
      return [];
    }
    if (embed !== undefined && context.relationship(embed)?.external === true) {
      report("import/external-link-dropped", "Picture linked from outside the file dropped.");
      return [];
    }

    const box = context.box(node);
    if (box === undefined || box.w <= 0 || box.h <= 0) {
      report("import/element-dropped", "Picture has no usable rectangle.", {
        kind: "image",
        reason: "geometry",
      });
      return [];
    }
    const props = nonVisualProps(node);
    const alt = readAlt(props, context);
    const ref = embed === undefined || embed === "" ? undefined : await context.acceptImage(embed);
    if (ref === undefined) {
      if (embed === undefined || embed === "") {
        report("import/image-placeholder", "Picture without data replaced by a placeholder.");
      }
      return [placeholder(box, alt)];
    }

    const image: NewImage = {
      type: "image",
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      asset: ref.id,
    };
    if (box.rotation !== 0) image.rotation = box.rotation;
    if (box.flipH) image.flipH = true;
    if (box.flipV) image.flipV = true;

    const crop = blipFill === undefined ? undefined : readCrop(blipFill, context);
    if (crop === null) return [];
    if (crop !== undefined) image.crop = crop;
    if (blipFill !== undefined && child(blipFill, NS.a, "tile") !== undefined) {
      report("import/image-degraded", "Tiled picture stretched.");
    }
    const opacity = readOpacity(blip, context);
    if (opacity === null) return [];
    if (opacity !== undefined) image.opacity = opacity;
    if (
      blip !== undefined &&
      elements(blip).some((c) => !NEUTRAL_BLIP.some((n) => is(c, NS.a, n)))
    ) {
      report("import/image-degraded", "Picture effects dropped.");
    }

    const spPr = child(node, NS.p, "spPr");
    const geometry = geometryOf(spPr);
    if (geometry.preset === "ellipse") image.mask = "ellipse";
    else if (geometry.preset !== "rect")
      report("import/image-degraded", "Picture mask replaced by a rectangle.");
    if (spPr !== undefined && hasFrameOrEffects(spPr)) {
      report("import/image-degraded", "Picture frame and effects dropped.");
    }

    if (alt !== undefined) image.alt = alt;
    const hyperlink = props === undefined ? undefined : child(props, NS.a, "hlinkClick");
    const link = hyperlink === undefined ? undefined : context.link(hyperlink);
    if (link !== undefined) image.link = link;
    return [image];
  },
};

/** `a:blipFill` of a shape's own `p:spPr`, if it is the fill. */
function pictureFill(node: XmlNode): XmlNode | undefined {
  const spPr = child(node, NS.p, "spPr");
  return spPr === undefined ? undefined : child(spPr, NS.a, "blipFill");
}

function isMedia(node: XmlNode): boolean {
  const nv = nonVisual(node);
  const nvPr = nv === undefined ? undefined : child(nv, NS.p, "nvPr");
  if (nvPr === undefined) return false;
  if (elements(nvPr).some((c) => MEDIA.some((m) => is(c, NS.a, m)))) return true;
  const extLst = child(nvPr, NS.p, "extLst");
  return (extLst === undefined ? [] : elements(extLst)).some((ext) =>
    elements(ext).some((c) => is(c, NS.p14, "media")),
  );
}

function readAlt(props: XmlNode | undefined, context: ImportContext): string | undefined {
  const raw = props === undefined ? undefined : attr(props, "descr");
  if (raw === undefined) return undefined;
  const cleaned = cleanString(raw, STRING_RULES.alt);
  if (cleaned.clamped) {
    context.diagnostics.add("import/value-clamped", "Alt text cut to the schema limits.", {
      data: { field: "alt", length: raw.length, max: STRING_RULES.alt.max },
    });
  }
  return cleaned.value;
}

/** Crop of `a:srcRect`; `null` when nothing visible remains (the element is dropped). */
function readCrop(blipFill: XmlNode, context: ImportContext): NewImage["crop"] | null | undefined {
  const rect = child(blipFill, NS.a, "srcRect");
  if (rect === undefined) return undefined;
  const crop = { l: 0, t: 0, r: 0, b: 0 };
  let negative = false;
  for (const side of ["l", "t", "r", "b"] as const) {
    const value = intAttr(rect, side) ?? 0;
    if (value < 0) negative = true;
    crop[side] = Math.max(0, percentageToFraction(value, PRECISION.tenThousandths));
  }
  if (negative) {
    context.diagnostics.add("import/image-degraded", "Negative crop set to 0.");
  }
  if (crop.l + crop.r >= 1 || crop.t + crop.b >= 1) {
    context.diagnostics.add(
      "import/element-dropped",
      "Crop leaves no visible part of the picture.",
      {
        data: { kind: "image", reason: "crop", crop },
      },
    );
    return null;
  }
  return crop.l === 0 && crop.t === 0 && crop.r === 0 && crop.b === 0 ? undefined : crop;
}

/** `a:alphaModFix/@amt`; `null` for a fully transparent picture (dropped). */
function readOpacity(blip: XmlNode | undefined, context: ImportContext): number | null | undefined {
  const alpha = blip === undefined ? undefined : child(blip, NS.a, "alphaModFix");
  if (alpha === undefined) return undefined;
  const raw = percentageToFraction(intAttr(alpha, "amt") ?? 100_000);
  if (raw <= 0) {
    context.diagnostics.add("import/element-dropped", "Fully transparent picture dropped.", {
      data: { kind: "image", reason: "opacity" },
    });
    return null;
  }
  if (raw > 1) {
    context.diagnostics.add("import/value-clamped", "Picture opacity clamped to 1.", {
      data: { field: "opacity", value: raw },
    });
    return undefined;
  }
  return raw === 1 ? undefined : raw;
}

function hasFrameOrEffects(spPr: XmlNode): boolean {
  const line = child(spPr, NS.a, "ln");
  const visibleLine =
    line !== undefined &&
    elements(line).some((c) => ["solidFill", "gradFill", "pattFill"].some((f) => is(c, NS.a, f)));
  const effects = elements(spPr).some(
    (c) =>
      (is(c, NS.a, "effectLst") && elements(c).length > 0) ||
      is(c, NS.a, "effectDag") ||
      is(c, NS.a, "scene3d") ||
      is(c, NS.a, "sp3d"),
  );
  return visibleLine || effects;
}

/** The placeholder shape of image.md, "Импорт": same box, alt text or `Image` in the middle. */
function placeholder(box: PlacedBox, alt: string | undefined): NewElement {
  const shape: NewElement = {
    type: "shape",
    geometry: "rect",
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    fill: { color: IMAGE_PLACEHOLDER.fill },
    stroke: { color: IMAGE_PLACEHOLDER.stroke, width: 1 },
    text: {
      valign: "middle",
      paragraphs: [
        {
          align: "center",
          runs: [
            {
              text: alt ?? IMAGE_PLACEHOLDER.label,
              font: IMAGE_PLACEHOLDER.font,
              size: IMAGE_PLACEHOLDER.size,
              color: IMAGE_PLACEHOLDER.text,
            },
          ],
        },
      ],
    },
  };
  if (box.rotation !== 0) shape.rotation = box.rotation;
  if (box.flipH) shape.flipH = true;
  if (box.flipV) shape.flipV = true;
  return shape;
}
