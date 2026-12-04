import { DEFAULT_INSET, TEXT_LAYOUT, type Paragraph, type TextBody } from "../../schema/text.ts";
import type { MeasureStyle, TextMeasurer } from "./measure.ts";

/**
 * Height estimate of a text body (04-semantic.md, "Оценка высоты"):
 *
 * 1. Available width: text area width minus the left and right insets and the list indent.
 * 2. Greedy line breaking: breaks at spaces and after hyphens; `\n` forces a break; a
 *    word wider than the line is broken between characters. Spaces at the end of a line
 *    take no width.
 * 3. Line height: largest font size on the line × `LINE_HEIGHT` × `lineSpacing`.
 * 4. Paragraph height: sum of its lines plus `spaceBefore` and `spaceAfter`.
 * 5. Text height: sum of paragraphs plus the top and bottom insets.
 */

interface Piece {
  text: string;
  style: MeasureStyle;
}

type Item =
  | { kind: "word"; pieces: Piece[]; width: number; size: number }
  | { kind: "space"; width: number; size: number }
  | { kind: "break"; size: number };

/** Words (possibly spanning runs), spaces and forced breaks of a paragraph. */
function items(paragraph: Paragraph, measurer: TextMeasurer): Item[] {
  const out: Item[] = [];
  let word: Extract<Item, { kind: "word" }> | undefined;
  const addToWord = (text: string, style: MeasureStyle, closes: boolean) => {
    if (text !== "") {
      word ??= { kind: "word", pieces: [], width: 0, size: 0 };
      word.pieces.push({ text, style });
      word.width += measurer.width(text, style);
      word.size = Math.max(word.size, style.size);
    }
    if (closes && word !== undefined) {
      out.push(word);
      word = undefined;
    }
  };
  for (const run of paragraph.runs) {
    const style: MeasureStyle = {
      font: run.font,
      size: run.size,
      bold: run.bold === true,
      italic: run.italic === true,
    };
    // Spaces, forced breaks, text up to and including a hyphen, other text.
    for (const [token] of run.text.matchAll(/ +|\n|[^ \n-]*-|[^ \n-]+/g)) {
      if (token.startsWith(" ")) {
        addToWord("", style, true);
        out.push({ kind: "space", width: measurer.width(token, style), size: run.size });
      } else if (token === "\n") {
        addToWord("", style, true);
        out.push({ kind: "break", size: run.size });
      } else {
        addToWord(token, style, token.endsWith("-"));
      }
    }
  }
  if (word !== undefined) out.push(word);
  return out;
}

/** Largest font size of each line of the paragraph. */
function lineSizes(paragraph: Paragraph, available: number, measurer: TextMeasurer): number[] {
  const lines: number[] = [];
  const emptySize = paragraph.runs.reduce((max, r) => Math.max(max, r.size), -Infinity);
  let size = 0;
  let width = 0;
  let pendingSpace = 0;
  let filled = false;
  let wrapped = false;
  const endLine = (fallback: number) => {
    lines.push(size > 0 ? size : fallback);
    size = 0;
    width = 0;
    pendingSpace = 0;
    filled = false;
  };
  const place = (w: number, s: number) => {
    width += pendingSpace + w;
    pendingSpace = 0;
    size = Math.max(size, s);
    filled = true;
  };
  for (const item of items(paragraph, measurer)) {
    if (item.kind === "break") {
      endLine(item.size);
      wrapped = false;
    } else if (item.kind === "space") {
      // Spaces that start a wrapped line are swallowed; others count when a word follows.
      if (filled || !wrapped) {
        pendingSpace += item.width;
        size = Math.max(size, item.size);
      }
    } else {
      if (filled && width + pendingSpace + item.width > available) {
        endLine(item.size);
        wrapped = true;
      }
      if (item.width <= available || filled) {
        place(item.width, item.size);
        continue;
      }
      // A word wider than the line breaks between characters.
      for (const piece of item.pieces) {
        for (const char of piece.text) {
          const w = measurer.width(char, piece.style);
          if (filled && width + pendingSpace + w > available) {
            endLine(piece.style.size);
            wrapped = true;
          }
          place(w, piece.style.size);
        }
      }
    }
  }
  // The last line, possibly empty (an empty paragraph, or text ending with `\n`).
  endLine(emptySize);
  return lines;
}

/** Estimated height of the text in points, insets included. */
export function estimateTextHeight(body: TextBody, width: number, measurer: TextMeasurer): number {
  const inset = body.inset ?? DEFAULT_INSET;
  let height = inset.t + inset.b;
  for (const paragraph of body.paragraphs) {
    const indent =
      paragraph.list === undefined ? 0 : TEXT_LAYOUT.LIST_INDENT * ((paragraph.level ?? 0) + 1);
    const available =
      body.wrap === false ? Number.POSITIVE_INFINITY : width - inset.l - inset.r - indent;
    const lineSpacing = paragraph.lineSpacing ?? 1;
    for (const size of lineSizes(paragraph, available, measurer)) {
      height += size * TEXT_LAYOUT.LINE_HEIGHT * lineSpacing;
    }
    height += (paragraph.spaceBefore ?? 0) + (paragraph.spaceAfter ?? 0);
  }
  return height;
}

/** Fill ratio: estimated text height divided by the height of the text area. */
export function fillRatio(
  body: TextBody,
  box: { w: number; h: number },
  measurer: TextMeasurer,
): number {
  const height = estimateTextHeight(body, box.w, measurer);
  return box.h > 0 ? height / box.h : Number.POSITIVE_INFINITY;
}

/** Every font used by the runs of the body. */
export function fontsOf(body: TextBody): string[] {
  return [...new Set(body.paragraphs.flatMap((p) => p.runs.map((r) => r.font)))];
}
