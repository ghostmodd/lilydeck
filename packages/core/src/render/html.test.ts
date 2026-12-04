import { describe, expect, it } from "vitest";
import {
  CSS_PROPERTIES,
  HTML_ATTRIBUTES,
  HTML_TAGS,
  HtmlBuilderError,
  element,
  escapeHtml,
  formatNumber,
  text,
} from "./html.ts";

describe("07: safe HTML builder", () => {
  it("07 whitelist of tags: exactly the tags of the spec", () => {
    expect([...HTML_TAGS].sort()).toEqual(
      [
        "div",
        "p",
        "span",
        "br",
        "a",
        "img",
        "table",
        "colgroup",
        "col",
        "tbody",
        "tr",
        "td",
        "svg",
        "g",
        "path",
        "rect",
        "ellipse",
        "line",
        "polygon",
        "text",
        "tspan",
      ].sort(),
    );
  });

  it("07 whitelist of attributes: no event handlers, no other URL-bearing attributes", () => {
    for (const name of [...HTML_ATTRIBUTES, ...CSS_PROPERTIES]) {
      expect(name).not.toMatch(/^on/i);
      expect(["srcset", "formaction", "action", "xlink:href", "background"]).not.toContain(name);
    }
  });

  it("07 escaping: & < > \" ' in text and attribute values", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
    expect(text(`<script>"x"</script>`)).toBe("&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
    expect(element("img", { alt: `" onload="alert(1)` })).toBe(
      '<img alt="&quot; onload=&quot;alert(1)">',
    );
  });

  it("07 structure: attributes in insertion order, undefined omitted, void tags unclosed", () => {
    expect(element("span", { class: "a", alt: undefined, rowspan: 2 }, [text("x")])).toBe(
      '<span class="a" rowspan="2">x</span>',
    );
    expect(element("br")).toBe("<br>");
    expect(element("div", {}, [false, null, undefined, text("y")])).toBe("<div>y</div>");
  });

  it("07 styles: properties from the whitelist, values re-checked", () => {
    expect(
      element("div", { style: { left: "1pt", opacity: 0.5, transform: "rotate(30deg)" } }),
    ).toBe('<div style="left:1pt;opacity:0.5;transform:rotate(30deg)"></div>');
    expect(() => element("div", { style: { color: "red;background:url(x)" } })).toThrow(
      HtmlBuilderError,
    );
    expect(() => element("div", { style: { color: "expression(alert(1))" } })).toThrow(
      HtmlBuilderError,
    );
    expect(() => element("div", { style: { color: "url(x)" } })).toThrow(HtmlBuilderError);
    expect(() => element("div", { style: { color: "a:b" } })).toThrow(HtmlBuilderError);
  });

  it("07 URLs: href and src are re-checked against the allowed schemes", () => {
    expect(() => element("a", { href: "javascript:alert(1)" })).toThrow(HtmlBuilderError);
    expect(() => element("img", { src: "data:text/html,x" })).toThrow(HtmlBuilderError);
    expect(element("a", { href: "MAILTO:a@b.c" })).toBe('<a href="MAILTO:a@b.c"></a>');
    expect(element("img", { src: "data:image/png;base64,AA" })).toBe(
      '<img src="data:image/png;base64,AA">',
    );
  });

  it("07 names: a name outside the whitelists throws at run time and does not compile", () => {
    const tag = "script" as string;
    // @ts-expect-error -- a `string` tag is not a whitelisted tag
    expect(() => element(tag)).toThrow(HtmlBuilderError);
    // @ts-expect-error -- event handlers are not whitelisted
    expect(() => element("div", { onclick: "x" })).toThrow(HtmlBuilderError);
    const name = "onload" as string;
    // @ts-expect-error -- computed `string` keys are rejected
    expect(() => element("div", { [name]: "x" })).toThrow(HtmlBuilderError);
    // @ts-expect-error -- CSS properties are whitelisted too
    expect(() => element("div", { style: { behavior: "x" } })).toThrow(HtmlBuilderError);
    expect(() => element("div", { "data-lilideck-x": "1" })).not.toThrow();
    expect(() => element("div", { "data-lilideck-X y": "1" })).toThrow(HtmlBuilderError);
  });

  it("07 numbers: formatted by code, non-finite values become 0", () => {
    expect(formatNumber(1.5)).toBe("1.5");
    expect(formatNumber(-0)).toBe("0");
    expect(formatNumber(1e-7)).toBe("0");
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(1e300)).toBe("1000000000");
    expect(formatNumber(Number.NaN)).toBe("0");
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe("0");
    expect(formatNumber("12")).toBe("0");
    expect(formatNumber({})).toBe("0");
  });

  it("CR6: href follows the deck rule UrlSchema (scheme, length, characters)", () => {
    expect(element("a", { href: "MAILTO:a@b.c" })).toBe('<a href="MAILTO:a@b.c"></a>');
    for (const href of [
      "javascript:alert(1)",
      `https://e.com/${"a".repeat(2048)}`,
      "https://e.com/\u0085",
    ]) {
      expect(() => element("a", { href })).toThrow(HtmlBuilderError);
    }
  });
});
