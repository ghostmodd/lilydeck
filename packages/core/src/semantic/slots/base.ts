import { z } from "zod";
import { LIMITS } from "../../schema/limits.ts";
import { LabelSchema, pt, text } from "../../schema/primitives.ts";
import { ParagraphSchema, RunSchema, TextBodySchema } from "../../schema/text.ts";
import { ColorRefSchema, FontRefSchema } from "../template/refs.ts";
import { TEMPLATE_LIMITS } from "./contract.ts";

/** Names of layouts, slots and theme colors: the format of provenance labels. */
export const TemplateNameSchema = LabelSchema;

/** Text for the agent: what a layout is for, what a slot holds and how much fits. */
export const DescriptionSchema = text(TEMPLATE_LIMITS.descriptionLength);

/** `SlotBase` (03-template.md): name, frame on the slide, description, `required`. */
export const slotBaseShape = {
  name: TemplateNameSchema,
  x: pt(LIMITS.position),
  y: pt(LIMITS.position),
  w: pt({ minExclusive: 0, max: LIMITS.extent.max }),
  h: pt({ minExclusive: 0, max: LIMITS.extent.max }),
  description: DescriptionSchema,
  required: z.boolean().exactOptional(),
};

/**
 * `TextStyle` (03-template.md). Fields shared with canonical text reuse the canonical
 * schemas, so ranges, precision and defaults are the same.
 */
export const TextStyleSchema = z.strictObject({
  font: FontRefSchema,
  size: RunSchema.shape.size,
  color: ColorRefSchema,
  bold: RunSchema.shape.bold,
  italic: RunSchema.shape.italic,
  align: ParagraphSchema.shape.align,
  valign: TextBodySchema.shape.valign,
  lineSpacing: ParagraphSchema.shape.lineSpacing,
  spaceAfter: ParagraphSchema.shape.spaceAfter,
  inset: TextBodySchema.shape.inset,
  /** Color of links; `"$link"` when absent. */
  linkColor: ColorRefSchema.exactOptional(),
});

export type TextStyle = z.infer<typeof TextStyleSchema>;

/** Default `TextStyle.linkColor`. */
export const DEFAULT_LINK_COLOR = "$link";
