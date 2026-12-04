import { describe, expect, it } from "vitest";
import { parseXml } from "./parse_xml.ts";
import { textContent } from "./query.ts";
import { concat, el, text, xmlDocument } from "./write.ts";

const tricky = " <script>&amp; \"q\" 's' ]]> tab\there\nline 😀 ";

describe("XML writer", () => {
  it("writes the declaration, elements, attributes in insertion order and self-closing tags", () => {
    const doc = xmlDocument(
      el("p:sld", { "xmlns:p": "urn:p", b: 2, a: "1", skipped: undefined }, [
        el("p:cSld"),
        false,
        null,
        el("a:t", undefined, [text("x")]),
      ]),
    );
    expect(doc).toBe(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
        '<p:sld xmlns:p="urn:p" b="2" a="1"><p:cSld/><a:t>x</a:t></p:sld>',
    );
    expect(doc).not.toMatch(/DOCTYPE/);
  });

  it("escapes text: <, &, >, quotes, ]]>", () => {
    expect(text('<a> & "b" ]]>')).toBe("&lt;a&gt; &amp; &quot;b&quot; ]]&gt;");
  });

  it("escapes attributes, including tabs and newlines as character references", () => {
    expect(el("r", { v: 'a<b>&"c"\t\n' })).toBe('<r v="a&lt;b&gt;&amp;&quot;c&quot;&#9;&#10;"/>');
  });

  it("round-trips tricky strings through the reader unchanged", () => {
    const doc = xmlDocument(el("r", { v: tricky }, [text(tricky)]));
    const parsed = parseXml(new TextEncoder().encode(doc));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.value.attrs["v"]).toBe(tricky);
    expect(textContent(parsed.value)).toBe(tricky);
  });

  it("preserves a carriage return through escaping", () => {
    const parsed = parseXml(new TextEncoder().encode(el("r", { v: "a\rb" }, [text("c\rd")])));
    expect(parsed.ok && [parsed.value.attrs["v"], textContent(parsed.value)]).toEqual([
      "a\rb",
      "c\rd",
    ]);
  });

  it.each([
    ["U+FFFF", "a￿b"],
    ["U+FFFE", "￾"],
    ["lone high surrogate", "a\ud800b"],
    ["lone low surrogate", "\udc00"],
    ["NUL", "a\u0000"],
    ["control character U+0001", "\u0001"],
    ["control character U+001F", "\u001f"],
  ])("throws on %s, a validation defect", (_, value) => {
    expect(() => text(value)).toThrow(/not allowed in XML/);
    expect(() => el("r", { v: value })).toThrow(/not allowed in XML/);
  });

  it("throws on non-finite numbers", () => {
    expect(() => el("r", { v: Number.NaN })).toThrow();
    expect(() => el("r", { v: Infinity })).toThrow();
  });

  it("rejects names that are not literal types at compile time and bad names at run time", () => {
    const fromDeck: string = 'x onload="alert(1)"';
    // @ts-expect-error -- a `string`-typed element name is rejected by the type checker
    expect(() => el(fromDeck)).toThrow(/invalid name/);
    const key: string = "evil";
    // @ts-expect-error -- a record with computed `string` keys is rejected by the type checker
    expect(() => el("r", { [key]: "v" }, [])).not.toThrow();
    // Run-time check, for names that bypass the types with a cast.
    expect(() => el('r a="1"' as "r")).toThrow(/invalid name/);
    expect(() => el("r", { ['a="1" b' as "a"]: "v" })).toThrow(/invalid name/);
    expect(() => el("1r")).toThrow(/invalid name/);
    expect(() => el("")).toThrow(/invalid name/);
  });

  it("concatenates fragments and skips empty parts", () => {
    expect(concat([el("a"), undefined, el("b")])).toBe("<a/><b/>");
  });
});
