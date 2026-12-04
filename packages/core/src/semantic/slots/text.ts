import { z } from "zod";
import { appendPointer } from "../../diagnostics/pointer.ts";
import { diagnostic } from "../../diagnostics/result.ts";
import type { Diagnostic } from "../../diagnostics/types.ts";
import type { Element, NewElement } from "../../features/index.ts";
import type { ShapeElement } from "../../features/shape/schema.ts";
import { LIMITS } from "../../schema/limits.ts";
import { pt, text } from "../../schema/primitives.ts";
import type { Paragraph, TextBody } from "../../schema/text.ts";
import type { TextItem, TextValue } from "../../schema/values.ts";
import {
  MAX_LIST_LEVEL,
  deepestLevel,
  textValueToParagraphs,
  type TextLook,
} from "../text/build.ts";
import { DEFAULT_LINK_COLOR, TextStyleSchema, slotBaseShape } from "./base.ts";
import type { SlotContext, SlotKind, ThemeResolver } from "./contract.ts";

export const TextSlotSchema = z.strictObject({
  kind: z.literal("text"),
  ...slotBaseShape,
  role: z.enum(["title", "body"]).exactOptional(),
  style: TextStyleSchema,
  /** List kind of an array value; `"bullet"` when absent. */
  list: z.enum(["bullet", "number"]).exactOptional(),
  /** Allows shrinking the font on overflow, down to `minSize`. */
  fit: z.strictObject({ minSize: pt(LIMITS.fontSize) }).exactOptional(),
});

export type TextSlot = z.infer<typeof TextSlotSchema>;

/** A string of inline Markdown: the characters of `Run.text`. */
const MarkdownSchema = text(LIMITS.runTextLength, { multiline: true });

const TextItemValueSchema: z.ZodType<TextItem> = z.union([
  MarkdownSchema,
  z.strictObject({
    text: MarkdownSchema,
    get children() {
      return z.array(TextItemValueSchema).exactOptional();
    },
  }),
]);

/** `TextValue` in operations; lists are at most `LIMITS.listLevel.max` levels deep. */
export const TextValueInputSchema: z.ZodType<TextValue> = z
  .union([MarkdownSchema, z.array(TextItemValueSchema).min(1)])
  .refine((value) => deepestLevel(value) <= MAX_LIST_LEVEL, {
    message: `Lists nest at most ${MAX_LIST_LEVEL + 1} levels deep.`,
  });

/** Drops keys whose value is `undefined` (exact optional properties). */
function compact<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function lookFromSlot(slot: TextSlot, theme: ThemeResolver): TextLook {
  const style = slot.style;
  return {
    font: theme.font(style.font),
    size: style.size,
    color: theme.color(style.color),
    bold: style.bold === true,
    italic: style.italic === true,
    linkColor: theme.color(style.linkColor ?? DEFAULT_LINK_COLOR),
    paragraph: compact({
      align: style.align,
      lineSpacing: style.lineSpacing,
      spaceAfter: style.spaceAfter,
    }),
    list: slot.list ?? "bullet",
  };
}

/**
 * The look of an existing element (04 "Правила setSlot", S10): font and color of the
 * first run, properties of the first paragraph, the link color of the first link. Bold
 * and italic are those every run has: on the first run alone they may come from markup
 * (`"**18%** growth"`), and outline omits emphasis common to the whole text.
 */
function lookFromText(body: TextBody): TextLook {
  const paragraphs = body.paragraphs;
  const first = paragraphs[0] as Paragraph;
  const run = first.runs[0] as Paragraph["runs"][number];
  const runs = paragraphs.flatMap((p) => p.runs);
  const link = runs.find((r) => r.link !== undefined);
  // Emphasis common to every run: emphasis of the first run alone may come from markup.
  const visible = runs.filter((r) => r.text !== "");
  const every = (key: "bold" | "italic") =>
    visible.length > 0 ? visible.every((r) => r[key] === true) : run[key] === true;
  return {
    font: run.font,
    size: run.size,
    color: run.color,
    bold: every("bold"),
    italic: every("italic"),
    linkColor: link?.color ?? run.color,
    paragraph: compact({
      align: first.align,
      lineSpacing: first.lineSpacing,
      spaceBefore: first.spaceBefore,
      spaceAfter: first.spaceAfter,
    }),
    list: paragraphs.find((p) => p.list !== undefined)?.list ?? "bullet",
  };
}

function check(slot: TextSlot, ctx: { path: string }): Diagnostic[] {
  if (slot.fit !== undefined && slot.fit.minSize > slot.style.size) {
    return [
      diagnostic("schema/template-invalid", "fit.minSize must not exceed style.size.", {
        path: appendPointer(ctx.path, "fit", "minSize"),
      }),
    ];
  }
  return [];
}

function create(
  slot: TextSlot,
  value: TextValue,
  ctx: SlotContext & { theme: ThemeResolver },
): NewElement {
  const style = slot.style;
  const body: TextBody = {
    paragraphs: textValueToParagraphs(value, lookFromSlot(slot, ctx.theme)),
    ...compact({ valign: style.valign, inset: style.inset }),
  };
  const element: NewElement = {
    type: "shape",
    geometry: "rect",
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h,
    slot: slot.name,
    text: ctx.fitText(body, slot, slot.fit),
  };
  if (slot.role !== undefined) element.role = slot.role;
  return element;
}

function update(
  element: Element,
  value: TextValue,
  slot: TextSlot | undefined,
  ctx: SlotContext,
): Element | undefined {
  const shape = element as ShapeElement;
  let look: TextLook;
  if (shape.text !== undefined) {
    look = lookFromText(shape.text);
    if (slot !== undefined && ctx.theme !== undefined) {
      const fromSlot = lookFromSlot(slot, ctx.theme);
      look = { ...look, size: fromSlot.size, linkColor: fromSlot.linkColor, list: fromSlot.list };
    }
  } else if (slot !== undefined && ctx.theme !== undefined) {
    look = lookFromSlot(slot, ctx.theme);
  } else {
    ctx.report("op/slot-value-type", "The slot element has no text to take the style from.");
    return undefined;
  }
  const body: TextBody = { ...shape.text, paragraphs: textValueToParagraphs(value, look) };
  return { ...shape, text: ctx.fitText(body, shape, slot?.fit) };
}

export const textSlot = {
  kind: "text",
  schema: TextSlotSchema,
  value: TextValueInputSchema,
  updateNeedsTemplate: false,
  check,
  create,
  accepts: (element: Element) => element.type === "shape",
  update,
} satisfies SlotKind<typeof TextSlotSchema, TextValue>;
