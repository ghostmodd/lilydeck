/**
 * Size of the result of a tool that changed state (14-mcp.md, "Общие правила"; decision
 * M19). Such a tool never fails because of size: its lists are shortened from the end in
 * the order `slides`, `diagnostics`, `created`, `removedSlides`, and the number of dropped
 * entries is added to `<list>Omitted`. Each list is cut by a binary search over its
 * length; the value is measured as the text block will carry it (`JSON.stringify`).
 */
export const TRUNCATION_ORDER = ["slides", "diagnostics", "created", "removedSlides"] as const;

type ListKey = (typeof TRUNCATION_ORDER)[number];

const length = (value: unknown) => JSON.stringify(value).length;

/**
 * Returns `value` itself when it fits in `maxChars`, otherwise a shortened copy. Lists
 * that are absent stay absent. If the value does not fit even with every list empty, the
 * shortest form is returned anyway.
 */
export function fitMutationResult<T extends { [K in ListKey]?: unknown }>(
  value: T,
  maxChars: number,
): T {
  if (length(value) <= maxChars) return value;
  let current: Record<string, unknown> = { ...value };
  for (const key of TRUNCATION_ORDER) {
    const list = current[key];
    if (!Array.isArray(list) || list.length === 0) continue;
    const omittedKey = `${key}Omitted`;
    const before = typeof current[omittedKey] === "number" ? (current[omittedKey] as number) : 0;
    const withCount = (count: number): Record<string, unknown> => ({
      ...current,
      [key]: list.slice(0, count),
      [omittedKey]: before + list.length - count,
    });
    // Largest count that fits; 0 if none does.
    let low = 0;
    let high = list.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (length(withCount(middle)) <= maxChars) low = middle;
      else high = middle - 1;
    }
    current = withCount(low);
    if (length(current) <= maxChars) break;
  }
  return current as T;
}
