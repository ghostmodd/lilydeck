import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseInlineMarkdown } from "./parse.ts";
import { spansToMarkdown, type MarkdownSpan } from "./serialize.ts";

const plain = (text: string): MarkdownSpan => ({ text, bold: false, italic: false });
const span = (text: string, extra: Partial<MarkdownSpan>): MarkdownSpan => ({
  ...plain(text),
  ...extra,
});

/**
 * Normal form of spans, as rule 7 of 01-canonical.md for runs: empty spans are dropped
 * when there are others (otherwise the last stays, without emphasis, which Markdown cannot
 * express for empty text), neighbours with equal properties merge. A lone empty plain span
 * is no span at all.
 */
function merged(spans: readonly MarkdownSpan[]): MarkdownSpan[] {
  const nonEmpty = spans.filter((s) => s.text !== "");
  const kept =
    nonEmpty.length > 0
      ? nonEmpty
      : spans.slice(-1).map((s) => ({ ...s, bold: false, italic: false }));
  const out: MarkdownSpan[] = [];
  for (const s of kept) {
    const last = out.at(-1);
    if (last && last.bold === s.bold && last.italic === s.italic && last.url === s.url) {
      last.text += s.text;
    } else {
      out.push({ ...s });
    }
  }
  return out.filter((s) => s.text !== "" || s.url !== undefined);
}

describe("04: inline Markdown parser", () => {
  const cases: [string, string, MarkdownSpan[]][] = [
    ["plain text", "Hello, world", [plain("Hello, world")]],
    ["empty string", "", []],
    ["bold", "a **b** c", [plain("a "), span("b", { bold: true }), plain(" c")]],
    ["italic", "*a*", [span("a", { italic: true })]],
    ["bold and italic together", "***a***", [span("a", { bold: true, italic: true })]],
    [
      "italic nested in bold",
      "**bold *both* bold**",
      [
        span("bold ", { bold: true }),
        span("both", { bold: true, italic: true }),
        span(" bold", { bold: true }),
      ],
    ],
    [
      "bold nested in italic",
      "*it **both***",
      [span("it ", { italic: true }), span("both", { bold: true, italic: true })],
    ],
    [
      "bold followed by italic",
      "**a***b*",
      [span("a", { bold: true }), span("b", { italic: true })],
    ],
    ["link", "[site](https://e.com)", [span("site", { url: "https://e.com" })]],
    ["mailto link", "[mail](mailto:a@b.c)", [span("mail", { url: "mailto:a@b.c" })]],
    [
      "emphasis inside a link",
      "[**bold** link](http://e.com)",
      [span("bold", { bold: true, url: "http://e.com" }), span(" link", { url: "http://e.com" })],
    ],
    [
      "link inside bold",
      "**see [docs](https://e.com) now**",
      [
        span("see ", { bold: true }),
        span("docs", { bold: true, url: "https://e.com" }),
        span(" now", { bold: true }),
      ],
    ],
    ["unpaired bold marker", "a ** b", [plain("a ** b")]],
    ["unpaired italic marker", "2 * 3", [plain("2 * 3")]],
    ["one unpaired marker among pairs", "**a *b**", [span("a *b", { bold: true })]],
    ["four asterisks are literal", "a****b", [plain("a****b")]],
    ["forbidden link scheme", "[x](javascript:alert(1))", [plain("[x](javascript:alert(1))")]],
    ["link without a scheme", "[x](example.com)", [plain("[x](example.com)")]],
    ["brackets without a URL", "[x] (y)", [plain("[x] (y)")]],
    ["escapes", "\\*a\\* \\[b\\] \\(c\\) \\\\", [plain("*a* [b] (c) \\")]],
    ["other backslashes are literal", "C:\\dir\\n", [plain("C:\\dir\\n")]],
    [
      "escaped parentheses in a URL",
      "[w](https://e.com/a_\\(b\\))",
      [span("w", { url: "https://e.com/a_(b)" })],
    ],
    ["empty link text", "[](https://e.com)", [span("", { url: "https://e.com" })]],
    ["other Markdown stays literal", "# Title `code` _x_", [plain("# Title `code` _x_")]],
  ];

  for (const [name, source, expected] of cases) {
    it(`04: inline Markdown — ${name}`, () => {
      expect(parseInlineMarkdown(source)).toEqual(expected);
    });
  }
});

describe("04: inline Markdown serializer", () => {
  it("04: emphasis is written as toggles, links close emphasis", () => {
    expect(
      spansToMarkdown([
        span("a", { bold: true }),
        span("b", { italic: true }),
        plain(" "),
        span("c", { bold: true, url: "https://e.com" }),
      ]),
    ).toBe("**a***b* [**c**](https://e.com)");
  });
});

const arbSpan = fc.record({
  text: fc
    .array(fc.constantFrom(..."ab *[]()\\-_#`!АЯ😀\n"), { maxLength: 6 })
    .map((cs) => cs.join("")),
  bold: fc.boolean(),
  italic: fc.boolean(),
  url: fc.option(fc.constantFrom("https://e.com/a_(b)", "mailto:x@y.z", "HTTP://E.COM/\\"), {
    nil: undefined,
  }),
});

describe("04: inline Markdown round trip", () => {
  it("04: serializing runs to Markdown and parsing back gives the same runs after normalization", () => {
    fc.assert(
      fc.property(fc.array(arbSpan, { maxLength: 8 }), (raw) => {
        const spans = merged(
          raw.map((s) => {
            const out: MarkdownSpan = { text: s.text, bold: s.bold, italic: s.italic };
            if (s.url !== undefined) out.url = s.url;
            return out;
          }),
        );
        expect(merged(parseInlineMarkdown(spansToMarkdown(spans)))).toEqual(spans);
      }),
      { numRuns: 2000 },
    );
  });

  it("04: the parser never throws", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom(..."*[]()\\ab:/h") }), (source) => {
        parseInlineMarkdown(source);
      }),
    );
  });
});
