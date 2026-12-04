// Property tests: hostile bytes never make the reader throw (10-diagnostics, rules).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseXml } from "./parse_xml.ts";

const encoder = new TextEncoder();
const valid =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
  '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><p:cSld name="x &amp; y"><a:t>Hi &lt;there&gt;</a:t>' +
  "<![CDATA[raw]]><!-- note --></p:cSld></p:sld>";

function parsesOrFails(bytes: Uint8Array): void {
  const result = parseXml(bytes, { limits: { maxXmlDepth: 16 } });
  expect(result.ok || result.diagnostics[0]?.severity === "error").toBe(true);
}

describe("xml reader robustness", () => {
  it("never throws on random bytes", () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 512 }), parsesOrFails));
  });

  it("never throws on random strings", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 256 }), (s) =>
        parsesOrFails(encoder.encode(s)),
      ),
    );
  });

  it("never throws on truncated or corrupted documents", () => {
    const bytes = encoder.encode(valid);
    const mutation = fc.tuple(
      fc.nat({ max: bytes.length }),
      fc.array(
        fc.tuple(
          fc.nat({ max: bytes.length - 1 }),
          fc.constantFrom(...encoder.encode("<>&;\"'/=![]?:x \u0000")),
        ),
        {
          maxLength: 6,
        },
      ),
    );
    fc.assert(
      fc.property(mutation, ([cut, changes]) => {
        const copy = bytes.slice(0, cut);
        for (const [index, value] of changes) if (index < copy.length) copy[index] = value;
        parsesOrFails(copy);
      }),
      { numRuns: 500 },
    );
  });
});
