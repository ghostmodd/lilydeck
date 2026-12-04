/**
 * DrawingML text enumerations by canonical value: one forward table per enum, written by
 * export as is and read by import through `reverseTable` plus its own extra values.
 */
import type { Paragraph, TextBody } from "../../schema/text.ts";

/** `a:bodyPr/@anchor` by `TextBody.valign`. */
export const TEXT_ANCHOR = { top: "t", middle: "ctr", bottom: "b" } as const satisfies Record<
  NonNullable<TextBody["valign"]>,
  string
>;

/** `a:pPr/@algn` by `Paragraph.align`. */
export const PARAGRAPH_ALIGN = {
  left: "l",
  center: "ctr",
  right: "r",
  justify: "just",
} as const satisfies Record<NonNullable<Paragraph["align"]>, string>;

/** `a:buAutoNum/@type` of a numbered list (01-canonical.md: arabic numbers with a period). */
export const LIST_AUTONUMBER = { number: "arabicPeriod" } as const satisfies Partial<
  Record<NonNullable<Paragraph["list"]>, string>
>;

/**
 * Reverse of a forward table: OOXML value → canonical value. A `Map`, so a value from the
 * file such as `constructor` or `__proto__` never matches an inherited property.
 */
export function reverseTable<K extends string, V extends string>(
  table: Readonly<Record<K, V>>,
): Map<string, K> {
  return new Map(Object.entries<V>(table).map(([key, value]) => [value, key as K]));
}
