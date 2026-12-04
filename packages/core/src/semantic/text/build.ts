import { parseInlineMarkdown } from "../../internal/inline_markdown/parse.ts";
import { LIMITS } from "../../schema/limits.ts";
import type { Paragraph, Run, TextBody } from "../../schema/text.ts";
import type { TextItem, TextValue } from "../../schema/values.ts";

/** Concrete look of slot text: every value resolved, no theme references. */
export interface TextLook {
  font: string;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  linkColor: string;
  /** Paragraph properties copied to every paragraph. */
  paragraph: Pick<Paragraph, "align" | "lineSpacing" | "spaceBefore" | "spaceAfter">;
  list: "bullet" | "number";
}

/** Runs of one inline Markdown string (04 "Текстовый слот"). */
export function markdownToRuns(source: string, look: TextLook): Run[] {
  const spans = parseInlineMarkdown(source);
  if (spans.length === 0) spans.push({ text: "", bold: false, italic: false });
  return spans.map((span) => {
    const run: Run = {
      text: span.text,
      font: look.font,
      size: look.size,
      color: span.url === undefined ? look.color : look.linkColor,
    };
    if (look.bold || span.bold) run.bold = true;
    if (look.italic || span.italic) run.italic = true;
    if (span.url !== undefined) {
      run.underline = true;
      run.link = { url: span.url };
    }
    return run;
  });
}

/**
 * Paragraphs of a slot text value: a string is plain paragraphs split at `\n`; an array
 * is a list whose `level` follows the nesting of `children` (`\n` inside an item is a
 * line break).
 */
export function textValueToParagraphs(value: TextValue, look: TextLook): Paragraph[] {
  if (typeof value === "string") {
    return value
      .split("\n")
      .map((line) => ({ ...look.paragraph, runs: markdownToRuns(line, look) }));
  }
  const paragraphs: Paragraph[] = [];
  const visit = (items: readonly TextItem[], level: number) => {
    for (const item of items) {
      const source = typeof item === "string" ? item : item.text;
      const paragraph: Paragraph = {
        ...look.paragraph,
        list: look.list,
        runs: markdownToRuns(source, look),
      };
      if (level > 0) paragraph.level = level;
      paragraphs.push(paragraph);
      if (typeof item !== "string" && item.children !== undefined) visit(item.children, level + 1);
    }
  };
  visit(value, 0);
  return paragraphs;
}

/** Deepest list level of a value (0 for a string or a flat list). */
export function deepestLevel(value: TextValue): number {
  if (typeof value === "string") return 0;
  const depth = (items: readonly TextItem[], level: number): number =>
    items.reduce(
      (deepest, item) =>
        typeof item !== "string" && item.children !== undefined && item.children.length > 0
          ? Math.max(deepest, depth(item.children, level + 1))
          : deepest,
      level,
    );
  return depth(value, 0);
}

export const MAX_LIST_LEVEL = LIMITS.listLevel.max;

/** Sets the font size of every run. */
export function withFontSize(body: TextBody, size: number): TextBody {
  return {
    ...body,
    paragraphs: body.paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r, size })) })),
  };
}
