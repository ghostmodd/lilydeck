import { z } from "zod";
import { AssetIdSchema } from "./primitives.ts";

/**
 * Slot values shared by operations and outline (04-semantic.md, "Значения слотов").
 * Strings are inline Markdown (`internal/inline_markdown`). Table and chart values are
 * added by their features.
 */

/** A list item: inline Markdown, optionally with nested items. */
export type TextItem = string | { text: string; children?: TextItem[] };

export const TextItemSchema: z.ZodType<TextItem> = z.union([
  z.string(),
  z.strictObject({
    text: z.string(),
    get children() {
      return z.array(TextItemSchema).exactOptional();
    },
  }),
]);

/** A string is plain paragraphs separated by `\n`; an array is a list. */
export const TextValueSchema = z.union([z.string(), z.array(TextItemSchema)]);
export type TextValue = z.infer<typeof TextValueSchema>;

export const ImageValueSchema = z.strictObject({
  asset: AssetIdSchema,
  alt: z.string().exactOptional(),
});
export type ImageValue = z.infer<typeof ImageValueSchema>;
