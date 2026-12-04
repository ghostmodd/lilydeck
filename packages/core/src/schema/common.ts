import { z } from "zod";
import { LIMITS, PRECISION } from "./limits.ts";
import { annotate, withDefault } from "./meta.ts";
import {
  AssetRefSchema,
  ColorSchema,
  ElementIdSchema,
  LabelSchema,
  SlideRefSchema,
  UrlSchema,
  decimal,
  pt,
} from "./primitives.ts";

export const SizeSchema = z.strictObject({
  w: pt(LIMITS.slideSize),
  h: pt(LIMITS.slideSize),
});

export const BackgroundSchema = z.union([
  z.strictObject({ color: ColorSchema }),
  z.strictObject({ image: AssetRefSchema }),
]);

export const LinkSchema = z.union([
  z.strictObject({ url: UrlSchema }),
  z.strictObject({ slide: SlideRefSchema }),
]);

const OpacitySchema = decimal(PRECISION.hundredths, LIMITS.opacity);

/** `opacity?`, absent means 1. Shared by Fill, Stroke and image. */
export const optionalOpacity = () => withDefault(OpacitySchema, 1);

export const FillSchema = z.strictObject({
  color: ColorSchema,
  opacity: optionalOpacity(),
});

/**
 * Stroke of release 0.1: no `dash` (roadmap.md, "Состав выпуска 0.1").
 * Extension point, stage 5: add `dash: withDefault(z.enum(["solid", "dash", "dot"]), "solid")`
 * here; nothing else in the common code changes.
 */
export const StrokeSchema = z.strictObject({
  color: ColorSchema,
  width: pt(LIMITS.strokeWidth),
  opacity: optionalOpacity(),
});

/** Fields every element has (`ElementBase`). Spread into each feature's strict object. */
export const elementBaseShape = {
  id: ElementIdSchema,
  x: pt(LIMITS.position),
  y: pt(LIMITS.position),
  w: pt(LIMITS.extent),
  h: pt(LIMITS.extent),
  slot: LabelSchema.exactOptional(),
};

const RotationSchema = annotate(decimal(PRECISION.hundredths, LIMITS.rotation), { modulo: 360 });

/** `Transform`: rotation and flips. shape and image have it; table and chart do not. */
export const transformShape = {
  rotation: withDefault(RotationSchema, 0),
  flipH: withDefault(z.boolean(), false),
  flipV: withDefault(z.boolean(), false),
};

export type Size = z.infer<typeof SizeSchema>;
export type Background = z.infer<typeof BackgroundSchema>;
export type Link = z.infer<typeof LinkSchema>;
export type Fill = z.infer<typeof FillSchema>;
export type Stroke = z.infer<typeof StrokeSchema>;
export type ElementBase = z.infer<z.ZodObject<typeof elementBaseShape>>;
export type Transform = z.infer<z.ZodObject<typeof transformShape>>;
