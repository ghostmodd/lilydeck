import { z } from "zod";
import { diagnostic } from "../../diagnostics/result.ts";
import { appendPointer } from "../../diagnostics/pointer.ts";
import type { Diagnostic } from "../../diagnostics/types.ts";
import {
  LinkSchema,
  elementBaseShape,
  optionalOpacity,
  transformShape,
} from "../../schema/common.ts";
import { LIMITS, PRECISION } from "../../schema/limits.ts";
import { withDefault } from "../../schema/meta.ts";
import { AssetRefSchema, decimal, text } from "../../schema/primitives.ts";
import type { CheckContext, FeatureSchema } from "../contract.ts";

/** Allowed relative difference between the element and the visible picture proportions. */
export const DISTORTION_TOLERANCE = 0.02;

const cropFraction = () => decimal(PRECISION.tenThousandths, { min: 0, maxExclusive: 1 });

export const NO_CROP = { l: 0, t: 0, r: 0, b: 0 } as const;

/**
 * Grey placeholder of features/image.md: the shape import puts in place of a picture it
 * cannot take, and what render draws when the host gives no URL. Stroke without `dash`
 * in release 0.1.
 */
export const IMAGE_PLACEHOLDER = {
  fill: "#E4E7EB",
  stroke: "#9AA5B1",
  text: "#52606D",
  font: "Arial",
  size: 12,
  label: "Image",
} as const;

export const ImageElementSchema = z.strictObject({
  type: z.literal("image"),
  ...elementBaseShape,
  ...transformShape,
  asset: AssetRefSchema,
  /** Fractions of the stored picture cut from each side. */
  crop: withDefault(
    z.strictObject({ l: cropFraction(), t: cropFraction(), r: cropFraction(), b: cropFraction() }),
    { ...NO_CROP },
  ),
  /** Absence means a rectangle. */
  mask: z.enum(["ellipse"]).exactOptional(),
  opacity: optionalOpacity(),
  alt: text(LIMITS.altLength).exactOptional(),
  link: LinkSchema.exactOptional(),
});

export type ImageElement = z.infer<typeof ImageElementSchema>;

function check(element: ImageElement, context: CheckContext): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const side of ["w", "h"] as const) {
    if (element[side] <= 0) {
      found.push(
        diagnostic("schema/geometry-constraint", `Image ${side} must be greater than 0.`, {
          path: appendPointer(context.path, side),
        }),
      );
    }
  }
  const crop = element.crop ?? NO_CROP;
  if (crop.l + crop.r >= 1) {
    found.push(
      diagnostic("schema/invalid-value", "Crop l + r must be less than 1.", {
        path: appendPointer(context.path, "crop"),
      }),
    );
  }
  if (crop.t + crop.b >= 1) {
    found.push(
      diagnostic("schema/invalid-value", "Crop t + b must be less than 1.", {
        path: appendPointer(context.path, "crop"),
      }),
    );
  }
  // `schema/unknown-asset` is reported by validate for every asset reference.
  const meta = context.deck.assets[element.asset];
  if (meta !== undefined && found.length === 0) {
    const pictureRatio =
      (meta.width * (1 - crop.l - crop.r)) / (meta.height * (1 - crop.t - crop.b));
    const elementRatio = element.w / element.h;
    const difference = Math.abs(elementRatio - pictureRatio) / pictureRatio;
    if (difference > DISTORTION_TOLERANCE) {
      found.push(
        diagnostic(
          "image/distorted",
          "Element proportions differ from the visible picture by more than 2%.",
          {
            path: context.path,
            data: { elementRatio, pictureRatio },
          },
        ),
      );
    }
  }
  return found;
}

export const imageFeature = {
  type: "image",
  schema: ImageElementSchema,
  check,
} satisfies FeatureSchema<typeof ImageElementSchema>;
