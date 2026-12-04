import { z } from "zod";
import { ElementSchema } from "../features/index.ts";
import { AssetMetaSchema } from "./asset.ts";
import { BackgroundSchema, SizeSchema } from "./common.ts";
import { LIMITS } from "./limits.ts";
import { AssetIdSchema, LabelSchema, SlideIdSchema, text } from "./primitives.ts";
import { safeRecord } from "./safe_record.ts";
import { FORMAT_VERSION } from "./version.ts";

export const SlideSchema = z.strictObject({
  id: SlideIdSchema,
  /** Layout the slide was created from. Provenance label. */
  layout: LabelSchema.exactOptional(),
  background: BackgroundSchema,
  /** Array order is z-order: the first element is at the bottom. */
  elements: z.array(ElementSchema).max(LIMITS.elementsPerSlide),
  /** Speaker notes, plain text; `\n` separates paragraphs. */
  notes: text(LIMITS.notesLength, { multiline: true }).exactOptional(),
});

export const DeckSchema = z.strictObject({
  version: z.literal(FORMAT_VERSION),
  size: SizeSchema,
  /** Template the slides were created from. Provenance label. */
  template: LabelSchema.exactOptional(),
  /** Manifest: metadata of the assets referenced by elements and backgrounds. */
  assets: safeRecord(AssetIdSchema, AssetMetaSchema),
  slides: z.array(SlideSchema).max(LIMITS.slides),
});

export type Slide = z.infer<typeof SlideSchema>;
export type Deck = z.infer<typeof DeckSchema>;
