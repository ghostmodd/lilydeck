export { AssetMetaSchema } from "./asset.ts";
export type { AssetMeta } from "./asset.ts";
export { BackgroundSchema, FillSchema, LinkSchema, SizeSchema, StrokeSchema } from "./common.ts";
export type { Background, ElementBase, Fill, Link, Size, Stroke, Transform } from "./common.ts";
export { DeckSchema, SlideSchema } from "./deck.ts";
export type { Deck, Slide } from "./deck.ts";
export { DEFAULT_SLIDE_SIZE, LIMITS, PRECISION } from "./limits.ts";
export {
  AssetIdSchema,
  ColorSchema,
  ElementIdSchema,
  FontNameSchema,
  LabelSchema,
  SlideIdSchema,
  UrlSchema,
} from "./primitives.ts";
export { DEFAULT_INSET, ParagraphSchema, RunSchema, TEXT_LAYOUT, TextBodySchema } from "./text.ts";
export type { Paragraph, Run, TextBody } from "./text.ts";
export { ImageValueSchema, TextItemSchema, TextValueSchema } from "./values.ts";
export type { ImageValue, TextItem, TextValue } from "./values.ts";
export { FORMAT_VERSION } from "./version.ts";
export type { FormatVersion } from "./version.ts";
