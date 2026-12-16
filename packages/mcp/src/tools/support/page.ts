/**
 * A page of a reading tool (14-mcp.md, "Общие правила"): items are added one by one while
 * the result fits in `maxResultChars`, so a page can be shorter than `limit`. When not even
 * one item fits, the call is `mcp/limit-exceeded`. The result is measured as the text block
 * will carry it (`JSON.stringify`).
 */
import { ToolError } from "../../errors.ts";

/**
 * The result that `build` makes of the items from `start`, at most `limit` of them. `build`
 * gets the page and the offset of the item after it, `undefined` when the page is the last.
 */
export function fitPage<T, R>(
  items: readonly T[],
  range: { start: number; limit: number; maxChars: number },
  build: (page: T[], nextOffset: number | undefined) => R,
): R {
  const end = Math.min(items.length, range.start + range.limit);
  const page: T[] = [];
  let result = build(page, undefined);
  for (let index = range.start; index < end; index++) {
    const next = index + 1 < items.length ? index + 1 : undefined;
    const candidate = build([...page, items[index] as T], next);
    if (JSON.stringify(candidate).length > range.maxChars) {
      if (page.length > 0) break;
      throw new ToolError(
        "mcp/limit-exceeded",
        `The result does not fit in ${range.maxChars} characters that this server returns.`,
        { data: { limit: "maxResultChars" } },
      );
    }
    page.push(items[index] as T);
    result = candidate;
  }
  return result;
}
