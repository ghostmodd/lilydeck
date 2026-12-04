import { z } from "zod";
import type { Element, NewElement } from "../../features/index.ts";
import type { ImageElement } from "../../features/image/schema.ts";
import { LIMITS } from "../../schema/limits.ts";
import { AssetIdSchema, text } from "../../schema/primitives.ts";
import type { ImageValue } from "../../schema/values.ts";
import { slotBaseShape } from "./base.ts";
import type { SlotContext, SlotKind } from "./contract.ts";
import { placeInSlot } from "./image_placement.ts";

export const ImageSlotSchema = z.strictObject({
  kind: z.literal("image"),
  ...slotBaseShape,
  fit: z.enum(["contain", "cover"]),
  mask: z.enum(["ellipse"]).exactOptional(),
});

export type ImageSlot = z.infer<typeof ImageSlotSchema>;

/** `ImageValue` in operations. */
export const ImageValueInputSchema: z.ZodType<ImageValue> = z.strictObject({
  asset: AssetIdSchema,
  alt: text(LIMITS.altLength).exactOptional(),
});

/**
 * Fields an image slot computes: frame, crop, rotation, flips, mask, picture and alt.
 * Opacity and link of an existing element are kept by `setSlot`.
 */
function placed(slot: ImageSlot, value: ImageValue, ctx: SlotContext) {
  const meta = ctx.asset(value.asset, `${ctx.path}/asset`);
  if (meta === undefined) return undefined;
  if (value.alt === undefined) {
    ctx.report("image/alt-missing", "The picture has no alt text; the agent cannot see it.");
  }
  const placement = placeInSlot(slot, slot.fit, meta);
  return {
    ...placement,
    slot: slot.name,
    asset: value.asset,
    ...(value.alt === undefined ? {} : { alt: value.alt }),
    ...(slot.mask === undefined ? {} : { mask: slot.mask }),
  };
}

export const imageSlot = {
  kind: "image",
  schema: ImageSlotSchema,
  value: ImageValueInputSchema,
  updateNeedsTemplate: true,
  check: () => [],
  create(slot, value, ctx): NewElement | undefined {
    const fields = placed(slot, value, ctx);
    return fields === undefined ? undefined : { type: "image", ...fields };
  },
  accepts: (element: Element) => element.type === "image",
  update(element, value, slot, ctx): Element | undefined {
    if (slot === undefined) return undefined;
    const fields = placed(slot, value, ctx);
    if (fields === undefined) return undefined;
    const { id, opacity, link } = element as ImageElement;
    return {
      type: "image",
      id,
      ...fields,
      ...(opacity === undefined ? {} : { opacity }),
      ...(link === undefined ? {} : { link }),
    };
  },
} satisfies SlotKind<typeof ImageSlotSchema, ImageValue>;
