import type { TextBody } from "../../schema/text.ts";

/**
 * Text of a body without markup (04-semantic.md, "Тексты"): the runs of a paragraph joined,
 * `\n` between paragraphs. Styling and links are dropped.
 */
export function plainText(body: TextBody): string {
  return body.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");
}
