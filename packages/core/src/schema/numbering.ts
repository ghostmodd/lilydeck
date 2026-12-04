import { LIMITS } from "./limits.ts";

/** What numbering reads from a paragraph; any run-time type is tolerated. */
export interface NumberingSource {
  readonly list?: unknown;
  readonly level?: unknown;
}

/**
 * Numbers of `list: "number"` paragraphs (01-canonical.md, "Текст"): one plus the count of
 * preceding `number` paragraphs of the same level with no paragraph of the same or a
 * lower level without numbering between them. Deeper paragraphs do not break a sequence.
 * A paragraph without `list` counts as level 0; an invalid level counts as 0.
 *
 * Returns one entry per paragraph: the number, or undefined when it is not numbered.
 * Shared by the render, the text measurer and anything else that draws list markers.
 */
export function listNumbers(paragraphs: readonly NumberingSource[]): (number | undefined)[] {
  const counters: number[] = [];
  return paragraphs.map((paragraph) => {
    const numbered = paragraph.list === "number";
    const level = paragraph.list === undefined ? 0 : listLevel(paragraph.level);
    if (numbered) {
      counters.length = Math.max(counters.length, level + 1);
      const next = (counters[level] ?? 0) + 1;
      counters[level] = next;
      return next;
    }
    // Breaks the sequences of its own and every deeper level.
    if (counters.length > level) counters.length = level;
    return undefined;
  });
}

/** `level` if it is a valid list level, otherwise 0. */
export function listLevel(level: unknown): number {
  return typeof level === "number" &&
    Number.isInteger(level) &&
    level >= LIMITS.listLevel.min &&
    level <= LIMITS.listLevel.max
    ? level
    : 0;
}
