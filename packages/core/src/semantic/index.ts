/**
 * Entry point `lilideck/semantic` (13-repo.md): `apply`, `validateTemplate`,
 * `defaultTemplate`, operation and template types, `TextMeasurer`.
 */
export { apply } from "./apply.ts";
export type { ApplyContext, ApplyValue } from "./apply.ts";
export type { Created } from "./batch.ts";
export {
  AddElementOpSchema,
  AddSlideOpSchema,
  ElementPatchSchema,
  MAX_OPS,
  MoveSlideOpSchema,
  NewElementSchema,
  OpBatchSchema,
  OpSchema,
  RemoveElementOpSchema,
  RemoveSlideOpSchema,
  ReplaceSlideOpSchema,
  SetSlotOpSchema,
  UpdateElementOpSchema,
  UpdateSlideOpSchema,
} from "./ops/schema.ts";
export type {
  AddElementOp,
  AddSlideOp,
  ElementPatch,
  MoveSlideOp,
  Op,
  OpName,
  RemoveElementOp,
  RemoveSlideOp,
  ReplaceSlideOp,
  SetSlotOp,
  UpdateElementOp,
  UpdateSlideOp,
} from "./ops/schema.ts";
export { SlotSchema, SlotValueSchema } from "./slots/index.ts";
export type { Slot, SlotValue } from "./slots/index.ts";
export { TextSlotSchema } from "./slots/text.ts";
export type { TextSlot } from "./slots/text.ts";
export { ImageSlotSchema } from "./slots/image.ts";
export type { ImageSlot } from "./slots/image.ts";
export { TextStyleSchema } from "./slots/base.ts";
export type { TextStyle } from "./slots/base.ts";
export { TEMPLATE_LIMITS } from "./slots/contract.ts";
export { defaultTemplate } from "./template/default_template.ts";
export { ColorRefSchema, FontRefSchema } from "./template/refs.ts";
export {
  DecorElementSchema,
  LayoutSchema,
  TemplateSchema,
  ThemeSchema,
} from "./template/schema.ts";
export type { DecorElement, Layout, Template, Theme } from "./template/schema.ts";
export { validateTemplate } from "./template/validate_template.ts";
export { defaultMeasurer } from "./text/measure.ts";
export type { MeasureStyle, TextMeasurer } from "./text/measure.ts";
