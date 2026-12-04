import { describe, expect, it } from "vitest";
import {
  deepXml,
  entityExpansionXml,
  externalEntityXml,
  largeXml,
} from "../../../test/support/malicious/xml.ts";
import type { XmlNode } from "./contract.ts";
import { parseXml } from "./parse_xml.ts";
import { lookupNamespace } from "./query.ts";

const encoder = new TextEncoder();

function parse(source: string | Uint8Array): XmlNode {
  const result = parseXml(typeof source === "string" ? encoder.encode(source) : source);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
}

function code(
  source: string | Uint8Array,
  limits?: Parameters<typeof parseXml>[1],
): string | undefined {
  const result = parseXml(typeof source === "string" ? encoder.encode(source) : source, limits);
  return result.ok ? undefined : result.diagnostics[0]?.code;
}

describe("parseXml: tree", () => {
  it("keeps qualified names as in the source, attributes in order, text and CDATA", () => {
    const root = parse(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
        '<x:root xmlns:x="urn:x" b="2" a="1"><x:t> a &amp; b </x:t><![CDATA[<raw>]]>&#x1F600;</x:root>',
    );
    expect(root.name).toBe("x:root");
    expect(Object.keys(root.attrs)).toEqual(["xmlns:x", "b", "a"]);
    expect(root.children).toEqual([
      { name: "x:t", attrs: {}, children: [{ text: " a & b " }], scope: root.scope },
      { text: "<raw>😀" },
    ]);
  });

  it("returns null-prototype attribute records", () => {
    const root = parse('<r constructor="c"/>');
    expect(Object.getPrototypeOf(root.attrs)).toBeNull();
    expect(parse("<r/>").attrs["toString"]).toBeUndefined();
  });

  it("records namespace scopes per element", () => {
    const root = parse('<a:r xmlns:a="urn:a"><b:c xmlns:b="urn:b"/><a:d/></a:r>');
    const [c, d] = root.children as XmlNode[];
    expect(lookupNamespace(c!, "b")).toBe("urn:b");
    expect(lookupNamespace(c!, "a")).toBe("urn:a");
    expect(c?.scope?.declarations).toEqual(new Map([["b", "urn:b"]]));
    expect(c?.scope?.parent).toBe(root.scope);
    expect(d?.scope).toBe(root.scope);
  });

  it("decodes UTF-8 with BOM and UTF-16 with either BOM", () => {
    const text = '<?xml version="1.0" encoding="UTF-16"?><r>é😀</r>';
    expect(
      parse(new Uint8Array([0xef, 0xbb, 0xbf, ...encoder.encode("<r>é</r>")])).children,
    ).toEqual([{ text: "é" }]);
    expect(parse(utf16(text, true)).children).toEqual([{ text: "é😀" }]);
    expect(parse(utf16(text, false)).children).toEqual([{ text: "é😀" }]);
  });
});

describe("parseXml: hostile and malformed input", () => {
  it("rejects a DOCTYPE with an external entity with import/xml-doctype", () => {
    expect(code(externalEntityXml())).toBe("import/xml-doctype");
  });

  it("rejects an entity expansion bomb with import/xml-doctype", () => {
    expect(code(entityExpansionXml())).toBe("import/xml-doctype");
  });

  it("rejects any DOCTYPE, even a plain one or one larger than sax's buffer", () => {
    expect(code('<!DOCTYPE r SYSTEM "http://example.com/r.dtd"><r/>')).toBe("import/xml-doctype");
    expect(code(`<!DOCTYPE r [<!-- ${"x".repeat(70_000)} -->]><r/>`)).toBe("import/xml-doctype");
  });

  it("rejects nesting deeper than maxXmlDepth with limit/xml-depth", () => {
    expect(code(deepXml(129))).toBe("limit/xml-depth");
    expect(code(deepXml(128))).toBeUndefined();
    expect(code(deepXml(11), { limits: { maxXmlDepth: 10 } })).toBe("limit/xml-depth");
  });

  it("rejects a part larger than maxXmlPartBytes with limit/xml-size", () => {
    expect(code(largeXml(2000), { limits: { maxXmlPartBytes: 1000 } })).toBe("limit/xml-size");
    expect(code(largeXml(500), { limits: { maxXmlPartBytes: 1000 } })).toBeUndefined();
  });

  it("puts the part name into diagnostics", () => {
    const result = parseXml(deepXml(3), {
      limits: { maxXmlDepth: 2 },
      part: "ppt/slides/slide1.xml",
    });
    expect(result.diagnostics[0]?.data).toMatchObject({ part: "ppt/slides/slide1.xml" });
  });

  it.each([
    ["empty document", ""],
    ["no root", "   "],
    ["unclosed root", "<r>"],
    ["mismatched tags", "<r><a></b></r>"],
    ["two roots", "<a/><b/>"],
    ["text after root", "<a/>text"],
    ["unknown entity", "<r>&nbsp;</r>"],
    ["invalid character reference", "<r>&#0;</r>"],
    ["reference out of range", "<r>&#x110000;</r>"],
    ["unbound prefix", "<p:r/>"],
    ["unbound attribute prefix", '<r p:a="1"/>'],
    ["duplicate attribute", '<r a="1" a="2"/>'],
    [
      "duplicate attribute after namespace resolution",
      '<r xmlns:a="urn:x" xmlns:b="urn:x" a:x="1" b:x="2"/>',
    ],
    ["unquoted attribute", "<r a=1/>"],
  ])("rejects %s with import/xml-malformed", (_, source) => {
    expect(code(source)).toBe("import/xml-malformed");
  });

  it("rejects invalid UTF-8 and UTF-16 without a BOM", () => {
    expect(code(new Uint8Array([0x3c, 0x72, 0x3e, 0xff, 0x3c, 0x2f, 0x72, 0x3e]))).toBe(
      "import/xml-malformed",
    );
    expect(code(utf16("<r/>", true).subarray(2))).toBe("import/xml-malformed");
  });

  it("rejects an encoding declaration other than UTF-8 or UTF-16", () => {
    expect(code('<?xml version="1.0" encoding="ISO-8859-1"?><r/>')).toBe("import/xml-malformed");
    expect(code('<?xml version="1.0" encoding="UTF-16"?><r/>')).toBe("import/xml-malformed");
  });

  it("rejects a lone surrogate in UTF-16", () => {
    const bytes = new Uint8Array([
      0xff, 0xfe, 0x3c, 0, 0x72, 0, 0x3e, 0, 0x00, 0xd8, 0x3c, 0, 0x2f, 0, 0x72, 0, 0x3e, 0,
    ]);
    expect(code(bytes)).toBe("import/xml-malformed");
  });
});

function utf16(text: string, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, littleEndian);
  for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), littleEndian);
  return bytes;
}
