import { ARIAL_UNITS_PER_EM, ARIAL_WIDTHS, type WidthRanges } from "./arial_widths.ts";

/** Style of a string to measure: what the width of one line depends on. */
export interface MeasureStyle {
  font: string;
  /** Font size in points. */
  size: number;
  bold: boolean;
  italic: boolean;
}

/**
 * Text width oracle of the overflow estimator (04-semantic.md, "Подгонка текста").
 * A host MAY pass a precise one in `ApplyContext.measurer` (canvas in the browser, font
 * files in Node).
 *
 * Contract of a host measurer: synchronous and pure (equal arguments give equal results),
 * no access to the deck. `apply` checks the results (`checkedMeasurer`): a width that is
 * not a finite number ≥ 0 or a `knows` that is not a boolean throws `TypeError`, and an
 * exception of the measurer propagates out of `apply`; both are host bugs, not input
 * errors (10-diagnostics.md, "Правила").
 */
export interface TextMeasurer {
  /**
   * Width of a string without line breaks, in points: a finite number ≥ 0. `text` is a
   * word, a space run or one character; `style.size` is a font size in points.
   */
  width(text: string, style: MeasureStyle): number;
  /** Whether precise data exists for the font: `false` gives `text/unknown-font-metrics`. */
  knows(font: string): boolean;
}

/** A host measurer whose results are checked against the `TextMeasurer` contract. */
export function checkedMeasurer(measurer: TextMeasurer): TextMeasurer {
  return {
    width(text, style) {
      const width: unknown = measurer.width(text, style);
      if (typeof width !== "number" || !Number.isFinite(width) || width < 0) {
        throw new TypeError(
          `TextMeasurer.width returned ${String(width)} for font ${JSON.stringify(style.font)}; ` +
            "expected a finite number >= 0.",
        );
      }
      return width;
    },
    knows(font) {
      const known: unknown = measurer.knows(font);
      if (typeof known !== "boolean") {
        throw new TypeError(`TextMeasurer.knows returned ${typeof known}; expected a boolean.`);
      }
      return known;
    },
  };
}

/** Width of a character outside the table, in em: ideographs and the rest. */
export const FALLBACK_EM = { wide: 1, other: 0.6 } as const;

/** Fonts the Arial table describes exactly: Arial and its metric clones. */
const ARIAL_COMPATIBLE = new Set(["arial", "liberation sans", "arimo"]);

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
 * Default estimator: the built-in Arial table (Liberation Sans metrics) for every font,
 * regular or bold; italic uses the upright widths, as Arial does. A character outside the
 * table is 1 em for ideographs and 0.6 em otherwise. No kerning.
 */
export const defaultMeasurer: TextMeasurer = {
  width(text, style) {
    const table = style.bold ? BOLD : REGULAR;
    let em = 0;
    for (const char of text) {
      const codePoint = char.codePointAt(0) as number;
      em += table.get(codePoint) ?? (WIDE.test(char) ? FALLBACK_EM.wide : FALLBACK_EM.other);
    }
    return em * style.size;
  },
  knows(font) {
    return ARIAL_COMPATIBLE.has(font.toLowerCase());
  },
};
