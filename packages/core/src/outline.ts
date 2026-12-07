import type { ChartValue } from "./features/chart/outline.ts";
import type { TableValue } from "./features/table/outline.ts";
import { outlineElement, type OutlineElement } from "./features/index.ts";
import { parseInlineMarkdown } from "./internal/inline_markdown/parse.ts";
import { spansToMarkdown } from "./internal/inline_markdown/serialize.ts";
import type { Background, Size } from "./schema/common.ts";
import type { Deck } from "./schema/deck.ts";
import type { ImageValue, TextItem, TextValue } from "./schema/values.ts";
import { FORMAT_VERSION } from "./schema/version.ts";
import { isRecord } from "./schema/walk.ts";

/** Value of a filled slot, in the form `setSlot` takes it (04-semantic.md, `SlotValue`). */
export type OutlineSlotValue = TextValue | ImageValue | TableValue | ChartValue;

export interface OutlineSlide {
  id: string;
  layout?: string;
  background: Background;
  /** Content of the elements with a `slot` label, in z-order. */
  slots?: Record<string, OutlineSlotValue>;
  /** Elements without a `slot` label, in z-order. */
  elements?: OutlineElement[];
  notes?: string;
}

export interface Outline {
  version: typeof FORMAT_VERSION;
  size: Size;
  template?: string;
  /** Picture sizes, so the agent can reason about proportions. */
  assets: Record<string, { type: string; width: number; height: number }>;
  slides: OutlineSlide[];
}

/**
 * Content of a projected element (04-semantic.md, `OutlineElement`): the field named
 * after the element type (`image`, `table`, `chart`), and `text` for a shape.
 */
function contentOf(projection: OutlineElement): OutlineSlotValue | undefined {
  const fields = projection as unknown as Record<string, OutlineSlotValue | undefined>;
  return fields[projection.type] ?? fields.text;
}

function mapText(value: TextValue, map: (markdown: string) => string): TextValue {
  if (typeof value === "string") return value.split("\n").map(map).join("\n");
  const item = (entry: TextItem): TextItem =>
    typeof entry === "string"
      ? map(entry)
      : {
          text: map(entry.text),
          ...(entry.children === undefined ? {} : { children: entry.children.map(item) }),
        };
  return value.map(item);
}

/**
 * Drops bold or italic that every character of a slot text has: that is the slot style
 * (a bold title), not markup the agent wrote. `setSlot` keeps such emphasis, so writing
 * the projected value back gives the same text.
 */
function withoutUniformEmphasis(value: TextValue): TextValue {
  const lines: string[] = [];
  mapText(value, (markdown) => {
    lines.push(markdown);
    return markdown;
  });
  const spans = lines.flatMap(parseInlineMarkdown).filter((s) => s.text !== "");
  const bold = spans.length > 0 && spans.every((s) => s.bold);
  const italic = spans.length > 0 && spans.every((s) => s.italic);
  if (!bold && !italic) return value;
  return mapText(value, (markdown) =>
    spansToMarkdown(
      parseInlineMarkdown(markdown).map((s) => ({
        ...s,
        bold: s.bold && !bold,
        italic: s.italic && !italic,
      })),
    ),
  );
}

/**
 * Compact read-only projection of a deck for the agent (04-semantic.md, "Outline"):
 * slot values in the vocabulary of `setSlot`, other elements through their feature
 * outliners, no geometry and no styles. Pure and deterministic.
 *
 * Precondition: `deck` passed `validate` (as every deck from `importPptx`, `apply`,
 * `createDeck` and `unpackBundle` did). `outline` has no `Result` and does not validate;
 * on an invalid deck the output is unspecified, and a value without `slides` and `assets`
 * throws `TypeError` (a caller bug, 10-diagnostics.md "Правила").
 */
export function outline(deck: Deck): Outline {
  const input: unknown = deck;
  if (!isRecord(input) || !Array.isArray(input.slides) || !isRecord(input.assets)) {
    throw new TypeError("outline: deck must be a valid deck; run validate first.");
  }
  // Maps keyed by deck strings are built from entries, never by assignment: a slot label
  // `__proto__` (a valid label) would otherwise replace the prototype and vanish.
  const assets: Outline["assets"] = Object.fromEntries(
    Object.keys(deck.assets)
      .sort()
      .flatMap((id) => {
        const meta = deck.assets[id];
        return meta === undefined
          ? []
          : [[id, { type: meta.type, width: meta.width, height: meta.height }] as const];
      }),
  );
  const slides = deck.slides.map((slide) => {
    const result: OutlineSlide = {
      id: slide.id,
      ...(slide.layout === undefined ? {} : { layout: slide.layout }),
      background: structuredClone(slide.background),
    };
    const slots = new Map<string, OutlineSlotValue>();
    const elements: OutlineElement[] = [];
    for (const element of slide.elements) {
      const projection = outlineElement(element);
      const content = element.slot === undefined ? undefined : contentOf(projection);
      if (element.slot !== undefined && content !== undefined) {
        slots.set(
          element.slot,
          typeof content === "string" || Array.isArray(content)
            ? withoutUniformEmphasis(content)
            : content,
        );
      } else elements.push(projection);
    }
    if (slots.size > 0) result.slots = Object.fromEntries(slots);
    if (elements.length > 0) result.elements = elements;
    if (slide.notes !== undefined) result.notes = slide.notes;
    return result;
  });
  return {
    version: FORMAT_VERSION,
    size: { ...deck.size },
    ...(deck.template === undefined ? {} : { template: deck.template }),
    assets,
    slides,
  };
}
