import type { Run } from "../../schema/text.ts";

/**
 * Serialization of canonical runs to the inline Markdown subset of 04-semantic.md.
 * Kept: bold, italic, links with a URL. Dropped: every other property, and slide links
 * (the subset has no syntax for them; the text stays).
 *
 * Emphasis is written as toggles: at each boundary only the markers whose state changes
 * are emitted (`**a***b*` is bold "a" then italic "b"), so `parseInlineMarkdown` reads
 * the result back into the same spans. A link closes all emphasis before `[` and its
 * text carries its own markers.
 */

const SPECIAL = /[\\*[\]()]/g;

/** Escapes `\`, `*`, `[`, `]`, `(`, `)` with a backslash. */
export function escapeMarkdown(text: string): string {
  return text.replace(SPECIAL, (c) => `\\${c}`);
}

/** Escapes `\`, `(`, `)` inside a link destination. */
export function escapeLinkUrl(url: string): string {
  return url.replace(/[\\()]/g, (c) => `\\${c}`);
}

/** Text with emphasis and an optional URL: the part of a run inline Markdown expresses. */
export interface MarkdownSpan {
  text: string;
  bold: boolean;
  italic: boolean;
  url?: string;
}

interface Emphasis {
  bold: boolean;
  italic: boolean;
}

const PLAIN: Emphasis = { bold: false, italic: false };

/** Markers that switch emphasis `from` → `to`: closers first, then openers. */
function toggles(from: Emphasis, to: Emphasis): string {
  let out = "";
  if (from.italic && !to.italic) out += "*";
  if (from.bold && !to.bold) out += "**";
  if (!from.bold && to.bold) out += "**";
  if (!from.italic && to.italic) out += "*";
  return out;
}

/** Emphasized spans without links, starting and ending without emphasis. */
function emphasized(spans: readonly MarkdownSpan[]): string {
  let out = "";
  let state = PLAIN;
  for (const span of spans) {
    if (span.text === "") continue;
    out += toggles(state, span) + escapeMarkdown(span.text);
    state = { bold: span.bold, italic: span.italic };
  }
  return out + toggles(state, PLAIN);
}

/** Inline Markdown of spans. Adjacent spans with equal properties are joined first. */
export function spansToMarkdown(spans: readonly MarkdownSpan[]): string {
  const merged: MarkdownSpan[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && last.bold === span.bold && last.italic === span.italic && last.url === span.url) {
      last.text += span.text;
    } else {
      merged.push({ ...span });
    }
  }
  let out = "";
  let index = 0;
  while (index < merged.length) {
    const url = (merged[index] as MarkdownSpan).url;
    const group: MarkdownSpan[] = [];
    while (index < merged.length && (merged[index] as MarkdownSpan).url === url) {
      group.push(merged[index] as MarkdownSpan);
      index += 1;
    }
    out += url === undefined ? emphasized(group) : `[${emphasized(group)}](${escapeLinkUrl(url)})`;
  }
  return out;
}

/** The Markdown-expressible part of a run. */
export function runToSpan(run: Run): MarkdownSpan {
  const span: MarkdownSpan = {
    text: run.text,
    bold: run.bold === true,
    italic: run.italic === true,
  };
  if (run.link !== undefined && "url" in run.link) span.url = run.link.url;
  return span;
}

/** Inline Markdown of one paragraph. */
export function runsToMarkdown(runs: readonly Run[]): string {
  return spansToMarkdown(runs.map(runToSpan));
}
