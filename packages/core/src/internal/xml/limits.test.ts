// Regression tests of the security review: namespace scopes (S-H1), attributes and chunked
// writing (S-M2), abortable parsing (S-M1). 08-security "Лимиты", "Правила XML".
import { describe, expect, it } from "vitest";
import type { Diagnostic } from "../../diagnostics/index.ts";
import type { XmlNode, XmlNsScope } from "./contract.ts";
import { parseXml, parseXmlAsync } from "./parse_xml.ts";
import { elements, lookupNamespace, textContent } from "./query.ts";

const encoder = new TextEncoder();

function failureOf(source: string, options?: Parameters<typeof parseXml>[1]): Diagnostic {
  const result = parseXml(encoder.encode(source), options);
  if (result.ok) throw new Error("parse unexpectedly succeeded");
  return result.diagnostics[0]!;
}

function parsed(source: string): XmlNode {
  const result = parseXml(encoder.encode(source));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
}

function declarations(count: number, prefix = "n"): string {
  let out = "";
  for (let i = 0; i < count; i++) out += ` xmlns:${prefix}${i}="urn:${i}"`;
  return out;
}

function attributes(count: number): string {
  let out = "";
  for (let i = 0; i < count; i++) out += ` a${i}=""`;
  return out;
}

/** Every distinct scope object reachable from the tree, chains included. */
function scopesOf(node: XmlNode, into = new Set<XmlNsScope>()): Set<XmlNsScope> {
  for (let scope = node.scope; scope !== undefined; scope = scope.parent) into.add(scope);
  for (const child of elements(node)) scopesOf(child, into);
  return into;
}

describe("S-H1: namespace scopes are chained, never copied", () => {
  it("S-H1: stored bindings are linear in declarations (K root + M child declarations)", () => {
    const K = 200;
    const M = 2000;
    const root = parsed(`<r${declarations(K)}>${'<c xmlns:z="urn:z"/>'.repeat(M)}</r>`);
    let stored = 0;
    for (const scope of scopesOf(root)) stored += scope.declarations.size;
    // The built-in `xml` binding, K on the root, one per child: no K × M copies.
    expect(stored).toBe(1 + K + M);
    const first = elements(root)[0]!;
    expect(first.scope?.declarations.size).toBe(1);
    expect(first.scope?.parent).toBe(root.scope);
  });

  it("S-H1: lookups walk the chain: inherited, overridden and default namespaces", () => {
    const root = parsed(
      '<r xmlns="urn:d" xmlns:a="urn:1"><x xmlns:a="urn:2"><a:y/></x><a:z/><w xmlns=""/></r>',
    );
    const [x, z, w] = elements(root) as [XmlNode, XmlNode, XmlNode];
    const y = elements(x)[0]!;
    expect(lookupNamespace(y, "a")).toBe("urn:2");
    expect(lookupNamespace(y, "")).toBe("urn:d");
    expect(lookupNamespace(z, "a")).toBe("urn:1");
    expect(lookupNamespace(w, "")).toBe("");
    expect(lookupNamespace(w, "missing")).toBeUndefined();
  });

  it("S-H1: more declarations in a part than maxXmlNamespaceDeclarations give limit/xml-namespaces", () => {
    const source = `<r${declarations(4)}>${'<c xmlns:z="urn:z"/>'.repeat(6)}</r>`;
    expect(
      parseXml(encoder.encode(source), { limits: { maxXmlNamespaceDeclarations: 10 } }).ok,
    ).toBe(true);
    const d = failureOf(source, { limits: { maxXmlNamespaceDeclarations: 9 }, part: "p.xml" });
    expect(d.code).toBe("limit/xml-namespaces");
    expect(d.data).toMatchObject({ limit: 9, part: "p.xml" });
  });

  it("S-H1: declarations on one element count toward maxXmlAttributes", () => {
    expect(failureOf(`<r${declarations(5)}/>`, { limits: { maxXmlAttributes: 4 } }).code).toBe(
      "limit/xml-attributes",
    );
  });

  it("S-H1: many elements under many bindings in scope parse in linear time", () => {
    // sax 1.6.1 copies every binding in scope after each close tag; with 255 bindings and
    // 200 000 elements that was ~51 million copies (seconds). Generous budget: no flakes.
    const source = `<r${declarations(255)}>${"<c/>".repeat(200_000)}</r>`;
    const started = performance.now();
    const result = parseXml(encoder.encode(source));
    expect(result.ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("S-M2: attribute limit and chunked writing", () => {
  it("S-M2: an element with more attributes than maxXmlAttributes gives limit/xml-attributes", () => {
    expect(parseXml(encoder.encode(`<r${attributes(256)}/>`)).ok).toBe(true);
    const d = failureOf(`<r${attributes(257)}/>`, { part: "p.xml" });
    expect(d.code).toBe("limit/xml-attributes");
    expect(d.data).toMatchObject({ limit: 256, part: "p.xml" });
  });

  it("S-M2: a tag with 400 000 attributes stops within one chunk past the limit", () => {
    // sax checks every new attribute against all earlier ones: unchecked, this tag takes minutes.
    const source = `<r${attributes(400_000)}/>`;
    const started = performance.now();
    const d = failureOf(source);
    expect(d.code).toBe("limit/xml-attributes");
    expect(Number(d.data?.["column"])).toBeLessThan(40 * 1024);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("S-M2: entities, CDATA and astral characters across chunk boundaries parse unchanged", () => {
    const unit = "a&amp;b&#x1F600;😀<![CDATA[<x>]]>";
    const expected = "a&b😀😀<x>";
    const count = 5000; // ~180 KB: many chunk boundaries at every offset of the unit
    const root = parsed(`<r>${unit.repeat(count)}<e k="${"v".repeat(40_000)}"/></r>`);
    expect(textContent(root)).toBe(expected.repeat(count));
    expect(elements(root)[0]?.attrs["k"]).toHaveLength(40_000);
  });
});

describe("N2: constructs longer than one chunk", () => {
  const big = "x".repeat(1024 * 1024);

  it("N2: a 1 MiB attribute value, comment, CDATA, text and tag name parse as one write did", async () => {
    const root = parsed(`<r a="${big}"><!--${big}--><![CDATA[${big}]]>${big}</r>`);
    expect(root.attrs["a"]).toBe(big);
    expect(textContent(root)).toBe(big + big);
    expect(parsed(`<r${big}/>`).name).toBe(`r${big}`);
    const async = await parseXmlAsync(encoder.encode(`<r a="${big}"><!--${big}--></r>`));
    expect(async.ok && async.value.attrs["a"]).toBe(big);
  });

  it("N2: an unterminated 1 MiB construct is still import/xml-malformed", () => {
    expect(failureOf(`<r a="${big}`).code).toBe("import/xml-malformed");
    expect(failureOf(`<r><!--${big}`).code).toBe("import/xml-malformed");
  });
});

describe("S-M1: parseXmlAsync", () => {
  const big = encoder.encode(`<r>${"<c a='1'>text</c>".repeat(50_000)}</r>`);

  it("S-M1: gives the same tree and diagnostics as parseXml", async () => {
    expect(await parseXmlAsync(big)).toEqual(parseXml(big));
    const bad = encoder.encode(`<r${attributes(300)}/>`);
    expect(await parseXmlAsync(bad, { part: "p.xml" })).toEqual(parseXml(bad, { part: "p.xml" }));
  });

  it("S-M1: stops with import/aborted when the signal is aborted during a part", async () => {
    const controller = new AbortController();
    const pending = parseXmlAsync(big, { signal: controller.signal, part: "p.xml" });
    controller.abort(); // lands at the first yield, long before the end of the part
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toMatchObject([
      { code: "import/aborted", severity: "error", data: { part: "p.xml" } },
    ]);
  });

  it("S-M1: an already aborted signal stops before parsing", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await parseXmlAsync(big, { signal: controller.signal });
    expect(result.diagnostics.map((d) => d.code)).toEqual(["import/aborted"]);
  });
});
