/**
 * What `tools/list` and `instructions` publish (14-mcp.md, "Общие правила"):
 *
 * - schemas are read by validators in many languages, so they carry no Unicode classes in
 *   patterns (`\p{…}`) and no safe-integer bounds on integers; the server checks those
 *   rules itself;
 * - descriptions and instructions never name a disabled tool: a sentence that names one
 *   is left out. Texts are written so that every such sentence is an optional hint.
 */
import type { ToolName } from "../names.ts";

/** `\p{Cc}` spelled as ranges every regular expression dialect reads. */
const CONTROL_CLASS = /\\p\{Cc\}/g;
const CONTROL_RANGES = "\\x00-\\x1F\\x7F-\\x9F";

/** The text without the sentences that name a disabled tool. */
export function withoutDisabled(text: string, disabled: ReadonlySet<ToolName>): string {
  if (disabled.size === 0) return text;
  const names = [...disabled];
  return text
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => !names.some((name) => sentence.includes(name)))
        .join(" "),
    )
    .filter((line) => line.trim() !== "")
    .join("\n");
}

/**
 * A published JSON Schema made portable, with descriptions that name no disabled tool. A
 * pattern with a Unicode class other than `\p{Cc}` is left out of the published schema.
 */
export function publishedSchema(value: unknown, disabled: ReadonlySet<ToolName>): unknown {
  if (Array.isArray(value)) return value.map((inner) => publishedSchema(inner, disabled));
  if (typeof value !== "object" || value === null) return value;
  const result: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === "pattern" && typeof inner === "string") {
      const pattern = inner.replace(CONTROL_CLASS, CONTROL_RANGES);
      if (!/\\[pP]\{/.test(pattern)) result[key] = pattern;
    } else if ((key === "minimum" || key === "maximum") && typeof inner === "number") {
      if (Math.abs(inner) !== Number.MAX_SAFE_INTEGER) result[key] = inner;
    } else if (key === "description" && typeof inner === "string") {
      const description = withoutDisabled(inner, disabled);
      if (description !== "") result[key] = description;
    } else {
      result[key] = publishedSchema(inner, disabled);
    }
  }
  return result;
}
