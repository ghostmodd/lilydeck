import { UrlSchema } from "../../schema/primitives.ts";
import type { MarkdownSpan } from "./serialize.ts";

/**
 * Parser of the inline Markdown subset (04-semantic.md, "Инлайн-Markdown"):
 *
 * - `\*`, `\[`, `\]`, `\(`, `\)`, `\\` are literal characters; any other backslash is
 *   literal itself.
 * - `[text](url)` is a link when the URL passes `UrlSchema` (`http:`, `https:`,
 *   `mailto:`); `\`, `(`, `)` are escaped inside the URL. Otherwise `[` is literal.
 *   Links do not nest.
 * - A run of 1, 2 or 3 asterisks toggles italic, bold, or both. Toggles of one kind pair
 *   up in order within their scope (the text outside links, or one link text); an
 *   unpaired last toggle stays a literal asterisk. Runs of 4 or more are literal.
 *   Emphasis inside a link text adds to the emphasis around the link.
 * - Everything else is literal text.
 *
 * `parseInlineMarkdown(spansToMarkdown(spans))` returns the same spans after merging
 * neighbours with equal properties (property-tested). Never throws.
 */

type Token =
  | { kind: "text"; text: string }
  | { kind: "stars"; count: number; bold: boolean; italic: boolean }
  | { kind: "link"; url: string; tokens: Token[] };

const ESCAPABLE = new Set(["\\", "*", "[", "]", "(", ")"]);

/** Splits plain text (no link syntax) into text and asterisk runs. */
function tokenizeEmphasis(source: string, out: Token[]): void {
  let text = "";
  let i = 0;
  const flush = () => {
    if (text !== "") out.push({ kind: "text", text });
    text = "";
  };
  while (i < source.length) {
    const c = source[i] as string;
    if (c === "\\" && i + 1 < source.length && ESCAPABLE.has(source[i + 1] as string)) {
      text += source[i + 1];
      i += 2;
    } else if (c === "*") {
      let end = i;
      while (source[end] === "*") end += 1;
      const count = end - i;
      if (count <= 3) {
        flush();
        out.push({ kind: "stars", count, bold: count >= 2, italic: count !== 2 });
      } else {
        text += source.slice(i, end);
      }
      i = end;
    } else {
      text += c;
      i += 1;
    }
  }
  flush();
}

/** Index after the unescaped `close` starting at `from`, or -1; fails on unescaped `stop`. */
function findClosing(source: string, from: number, close: string, stop?: string): number {
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (c === "\\" && i + 1 < source.length && ESCAPABLE.has(source[i + 1] as string)) {
      i += 1;
    } else if (c === close) {
      return i;
    } else if (c === stop) {
      return -1;
    }
  }
  return -1;
}

function unescapeUrl(raw: string): string {
  return raw.replace(/\\([\\()])/g, "$1");
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let plainStart = 0;
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c !== "[") {
      i += 1;
      continue;
    }
    const textEnd = findClosing(source, i + 1, "]", "[");
    const urlEnd =
      textEnd >= 0 && source[textEnd + 1] === "(" ? findClosing(source, textEnd + 2, ")") : -1;
    const url = urlEnd >= 0 ? unescapeUrl(source.slice(textEnd + 2, urlEnd)) : "";
    if (urlEnd < 0 || !UrlSchema.safeParse(url).success) {
      i += 1;
      continue;
    }
    tokenizeEmphasis(source.slice(plainStart, i), tokens);
    const inner: Token[] = [];
    tokenizeEmphasis(source.slice(i + 1, textEnd), inner);
    tokens.push({ kind: "link", url, tokens: inner });
    i = urlEnd + 1;
    plainStart = i;
  }
  tokenizeEmphasis(source.slice(plainStart), tokens);
  return tokens;
}

/**
 * Pairs toggles of each kind within one scope. Returns, per asterisk token, which of its
 * toggles are paired; unpaired ones become literal asterisks.
 */
function pairToggles(tokens: readonly Token[]): Map<Token, { bold: boolean; italic: boolean }> {
  const stars = tokens.filter((t) => t.kind === "stars");
  const paired = new Map(stars.map((t) => [t as Token, { bold: false, italic: false }]));
  for (const kind of ["bold", "italic"] as const) {
    const carriers = stars.filter((t) => t[kind]);
    const usable = carriers.length - (carriers.length % 2);
    for (const token of carriers.slice(0, usable))
      (paired.get(token) as Record<string, boolean>)[kind] = true;
  }
  return paired;
}

class SpanBuilder {
  readonly spans: MarkdownSpan[] = [];

  add(text: string, bold: boolean, italic: boolean, url: string | undefined): void {
    const last = this.spans.at(-1);
    if (last && last.bold === bold && last.italic === italic && last.url === url) {
      last.text += text;
      return;
    }
    if (text === "" && url === undefined) return;
    const span: MarkdownSpan = { text, bold, italic };
    if (url !== undefined) span.url = url;
    this.spans.push(span);
  }
}

function emit(
  tokens: readonly Token[],
  base: { bold: boolean; italic: boolean },
  url: string | undefined,
  out: SpanBuilder,
): void {
  const paired = pairToggles(tokens);
  let bold = false;
  let italic = false;
  for (const token of tokens) {
    if (token.kind === "text") {
      out.add(token.text, base.bold || bold, base.italic || italic, url);
    } else if (token.kind === "stars") {
      const used = paired.get(token) ?? { bold: false, italic: false };
      if (used.bold) bold = !bold;
      if (used.italic) italic = !italic;
      const literal = token.count - (used.bold ? 2 : 0) - (used.italic ? 1 : 0);
      if (literal > 0) out.add("*".repeat(literal), base.bold || bold, base.italic || italic, url);
    } else {
      const before = out.spans.length;
      emit(
        token.tokens,
        { bold: base.bold || bold, italic: base.italic || italic },
        token.url,
        out,
      );
      // An empty link text still yields a link span.
      if (out.spans.length === before || out.spans.at(-1)?.url !== token.url) {
        out.spans.push({
          text: "",
          bold: base.bold || bold,
          italic: base.italic || italic,
          url: token.url,
        });
      }
    }
  }
}

/** Spans of one inline Markdown string. An empty string gives no spans. */
export function parseInlineMarkdown(source: string): MarkdownSpan[] {
  const out = new SpanBuilder();
  emit(tokenize(source), { bold: false, italic: false }, undefined, out);
  return out.spans;
}
