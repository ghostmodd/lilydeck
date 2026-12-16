import { describe, expect, it } from "vitest";
import * as exportDrawingml from "../../export/drawingml.ts";
import * as exportOoxml from "../../export/ooxml.ts";
import * as importContract from "../../import/contract.ts";
import * as importRelationships from "../../import/relationships.ts";
import { relsPartName } from "../zip/index.ts";
import { LIST_AUTONUMBER, PARAGRAPH_ALIGN, TEXT_ANCHOR, reverseTable } from "./text.ts";
import {
  CONTENT_TYPE,
  GRAPHIC_DATA,
  NS,
  OBJECT_NAME_PREFIX,
  RELATIONSHIP_TYPE,
  objectName,
} from "./vocabulary.ts";

describe("internal/ooxml: one vocabulary for import and export", () => {
  it("CR5: import and export use the same namespace, relationship and content type tables", () => {
    expect(importContract.NS).toBe(NS);
    expect(importContract.GRAPHIC_DATA).toBe(GRAPHIC_DATA);
    expect(exportOoxml.NS).toBe(NS);
    expect(exportOoxml.RELATIONSHIP_TYPE).toBe(RELATIONSHIP_TYPE);
    expect(exportOoxml.CONTENT_TYPE).toBe(CONTENT_TYPE);
    expect(exportOoxml.relsPartName).toBe(relsPartName);
    expect(exportDrawingml.objectName).toBe(objectName);
    expect(importRelationships.MAIN_CONTENT_TYPES.has(CONTENT_TYPE.presentation)).toBe(true);
  });

  it("CR5: object names carry the lilydeck: prefix that import strips", () => {
    expect(objectName("e12")).toBe("lilydeck:e12");
    expect(objectName("s1").startsWith(OBJECT_NAME_PREFIX)).toBe(true);
  });

  it("CR5: relsPartName is the relationship part of a part, and of the package for an empty name", () => {
    expect(relsPartName("ppt/slides/slide1.xml")).toBe("ppt/slides/_rels/slide1.xml.rels");
    expect(relsPartName("ppt/presentation.xml")).toBe("ppt/_rels/presentation.xml.rels");
    expect(relsPartName("")).toBe("_rels/.rels");
    expect(exportOoxml.PART.rootRels).toBe("_rels/.rels");
  });

  it("CR18: reverse tables map every OOXML value back to its canonical value", () => {
    const tables: readonly Readonly<Record<string, string>>[] = [
      TEXT_ANCHOR,
      PARAGRAPH_ALIGN,
      LIST_AUTONUMBER,
    ];
    for (const table of tables) {
      const reverse = reverseTable(table);
      for (const [canonical, ooxml] of Object.entries(table)) {
        expect(reverse.get(ooxml)).toBe(canonical);
      }
      expect(reverse.size).toBe(Object.keys(table).length);
    }
  });

  it("S-L2: reverse tables do not answer for Object.prototype members", () => {
    const reverse = reverseTable(PARAGRAPH_ALIGN);
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(reverse.get(key)).toBeUndefined();
    }
  });
});
