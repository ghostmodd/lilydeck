import { z } from "zod";
import { FEATURES, type Element } from "../../features/index.ts";
import type { ElementObjectSchema } from "../../features/contract.ts";
import { SizeSchema } from "../../schema/common.ts";
import { AssetIdSchema, ColorSchema, FontNameSchema } from "../../schema/primitives.ts";
import { safeRecord } from "../../schema/safe_record.ts";
import { FORMAT_VERSION } from "../../schema/version.ts";
import { DescriptionSchema, TemplateNameSchema } from "../slots/base.ts";
import { TEMPLATE_LIMITS } from "../slots/contract.ts";
import { SlotSchema } from "../slots/index.ts";
import { ColorRefSchema, withThemeRefs } from "./refs.ts";

/** Element fields a template decor element does not have (03-template.md, `DecorElement`). */
const NOT_IN_DECOR = ["id", "slot", "role"] as const;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * A `shape` or `image` element without `id`, `slot` and `role`, where a color may be a
 * `ColorRef` and a font a `FontRef`. Built from the feature registry, so it follows the
 * canonical element schemas (and their release 0.1 subsets).
 */
export type DecorElement = DistributiveOmit<Element, (typeof NOT_IN_DECOR)[number]>;

function decorSchema(schema: ElementObjectSchema): ElementObjectSchema {
  const omitted = Object.fromEntries(
    NOT_IN_DECOR.filter((key) => key in schema.shape).map((key) => [key, true as const]),
  );
  return withThemeRefs(schema.omit(omitted) as unknown as ElementObjectSchema);
}

const decorSchemas = Object.values(FEATURES).map((f) => decorSchema(f.schema.schema));

export const DecorElementSchema = z.discriminatedUnion(
  "type",
  decorSchemas as [ElementObjectSchema, ...ElementObjectSchema[]],
) as unknown as z.ZodType<DecorElement>;

export const ThemeSchema = z.strictObject({
  /** Named colors; a reference to a color is `"$name"`. */
  colors: safeRecord(TemplateNameSchema, ColorSchema).refine(
    (colors) => Object.keys(colors).length <= TEMPLATE_LIMITS.themeColors,
    {
      message: `A theme has at most ${TEMPLATE_LIMITS.themeColors} colors.`,
    },
  ),
  fonts: z.strictObject({ heading: FontNameSchema, body: FontNameSchema }),
});

export const LayoutBackgroundSchema = z.union([
  z.strictObject({ color: ColorRefSchema }),
  z.strictObject({ image: AssetIdSchema }),
]);

export const LayoutSchema = z.strictObject({
  name: TemplateNameSchema,
  /** For the agent: when to choose this layout. */
  description: DescriptionSchema,
  background: LayoutBackgroundSchema,
  /** Copied into every slide below the slot content, in array order. */
  decor: z.array(DecorElementSchema).max(TEMPLATE_LIMITS.decorPerLayout),
  /** Array order is the z-order of the slot elements. */
  slots: z.array(SlotSchema).max(TEMPLATE_LIMITS.slotsPerLayout),
});

export const TemplateSchema = z.strictObject({
  version: z.literal(FORMAT_VERSION),
  name: TemplateNameSchema,
  size: SizeSchema,
  theme: ThemeSchema,
  layouts: z.array(LayoutSchema).max(TEMPLATE_LIMITS.layouts),
});

export type Theme = z.infer<typeof ThemeSchema>;
export type Layout = z.infer<typeof LayoutSchema>;
export type Template = z.infer<typeof TemplateSchema>;
