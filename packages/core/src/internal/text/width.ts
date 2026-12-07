/**
 * Width of a line of text from the built-in Arial table (04-semantic.md, "Подгонка текста";
 * decisions.md I118). Shared by the overflow estimator of `lilideck/semantic` and the
 * chart legend of `lilideck/render`.
 */
import { ARIAL_UNITS_PER_EM, ARIAL_WIDTHS, type WidthRanges } from "./arial_widths.ts";

/** Width of a character outside the table, in em: ideographs and the rest. */
export const FALLBACK_EM = { wide: 1, other: 0.6 } as const;

const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFF60\uFFE0-\uFFE6]/u;

function toLookup(ranges: WidthRanges): Map<number, number> {
  const lookup = new Map<number, number>();
  for (const [first, widths] of ranges) {
    widths.forEach((w, i) => {
      if (w > 0) lookup.set(first + i, w / ARIAL_UNITS_PER_EM);
    });
  }
  return lookup;
}

const REGULAR = toLookup(ARIAL_WIDTHS.regular);
const BOLD = toLookup(ARIAL_WIDTHS.bold);

/**
 * Width of `text` (no line breaks) at `size` points: Arial advance widths (Liberation Sans
 * metrics), regular or bold; a character outside the table is 1 em for ideographs and
 * 0.6 em otherwise. No kerning.
 */
export function arialWidth(text: string, size: number, bold = false): number {
  const table = bold ? BOLD : REGULAR;
  let em = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) as number;
    em += table.get(codePoint) ?? (WIDE.test(char) ? FALLBACK_EM.wide : FALLBACK_EM.other);
  }
  return em * size;
}
