import { describe, expect, it } from "vitest";
import type { XmlNode } from "./contract.ts";
import { parseXml } from "./parse_xml.ts";
import {
  attr,
  child,
  children,
  elements,
  is,
  localName,
  namespaceOf,
  textContent,
} from "./query.ts";

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function parse(source: string): XmlNode {
  const result = parseXml(new TextEncoder().encode(source));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
}

describe("namespace-aware queries", () => {
  // Same document twice: conventional prefixes, and unusual ones plus a default namespace.
  const conventional = parse(
    `<p:sld xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:cSld><p:spTree>` +
      `<p:sp><a:t>one</a:t></p:sp><p:pic r:embed="rId2" name="pic"/><p:sp><a:t>two</a:t></p:sp>` +
      `</p:spTree></p:cSld></p:sld>`,
  );
  const unusual = parse(
    `<sld xmlns="${P}" xmlns:d="${A}" xmlns:rel="${R}"><cSld><spTree>` +
      `<sp><d:t>one</d:t></sp><pic rel:embed="rId2" name="pic"/><sp><d:t>two</d:t></sp>` +
      `</spTree></cSld></sld>`,
  );

  it.each([
    ["conventional prefixes", conventional],
    ["other prefixes and a default namespace", unusual],
  ])("matches by namespace URI, not prefix (%s)", (_, root) => {
    expect(is(root, P, "sld")).toBe(true);
    const tree = child(child(root, P, "cSld")!, P, "spTree")!;
    expect(children(tree, P, "sp")).toHaveLength(2);
    expect(elements(tree)).toHaveLength(3);
    const pic = child(tree, P, "pic")!;
    expect(attr(pic, "embed", R)).toBe("rId2");
    expect(attr(pic, "name")).toBe("pic");
    expect(attr(pic, "embed")).toBeUndefined();
    expect(textContent(tree)).toBe("onetwo");
    expect(namespaceOf(child(children(tree, P, "sp")[0]!, A, "t")!)).toBe(A);
  });

  it("does not match a prefix bound to another URI", () => {
    const root = parse(`<p:sld xmlns:p="urn:not-pml"/>`);
    expect(is(root, P, "sld")).toBe(false);
    expect(namespaceOf(root)).toBe("urn:not-pml");
  });

  it("resolves an inner redeclaration of a prefix", () => {
    const root = parse(`<x:r xmlns:x="${P}"><x:sp xmlns:x="${A}"/></x:r>`);
    expect(child(root, A, "sp")).toBeDefined();
    expect(child(root, P, "sp")).toBeUndefined();
  });

  it("works on hand-built nodes using their own xmlns attributes", () => {
    const node: XmlNode = { name: "a:t", attrs: { "xmlns:a": A }, children: [{ text: "x" }] };
    expect(is(node, A, "t")).toBe(true);
    expect(attr(node, "toString")).toBeUndefined();
  });

  it("splits local names", () => {
    expect(localName("p:sp")).toBe("sp");
    expect(localName("sp")).toBe("sp");
  });
});
