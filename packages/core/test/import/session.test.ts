/**
 * `import/session.ts`: the picture gate of one import and the link rule (05-import.md,
 * "Недействительные связи"; 08-security.md, "Правила содержимого").
 */
import { describe, expect, it } from "vitest";
import { createMemoryAssetStore } from "../../src/assets/memory_store.ts";
import { createSink } from "../../src/diagnostics/result.ts";
import { RELATIONSHIP_TYPE } from "../../src/internal/ooxml/vocabulary.ts";
import { DEFAULT_IMPORT_LIMITS } from "../../src/import/limits.ts";
import type { PackageReader } from "../../src/import/package.ts";
import { ImportSession } from "../../src/import/session.ts";
import { importTree, para, run, sp, txBody } from "../support/pptx_builder.ts";

describe("import session", () => {
  it("CRq1: a picture relationship whose part cannot be read reports import/broken-relationship", async () => {
    const pkg = { bytes: async () => undefined } as unknown as PackageReader;
    const session = new ImportSession(
      pkg,
      createMemoryAssetStore(),
      DEFAULT_IMPORT_LIMITS,
      undefined,
      createSink(),
    );
    const sink = createSink();
    const outcome = await session.image(
      {
        id: "rId1",
        type: RELATIONSHIP_TYPE.image,
        target: "ppt/media/image1.png",
        external: false,
        broken: false,
      },
      "rId1",
      "ppt/slides/slide1.xml",
      sink,
    );
    expect(outcome).toEqual({ reason: "import/broken-relationship" });
    expect(sink.diagnostics.map((d) => [d.code, d.data])).toEqual([
      ["import/broken-relationship", { target: "ppt/media/image1.png" }],
    ]);
  });

  it("CR6: a link address follows UrlSchema: too long or with a control character is dropped", async () => {
    for (const target of [
      `https://example.com/${"a".repeat(2048)}`,
      "https://example.com/\u0085",
    ]) {
      const { elements, codes } = await importTree(
        sp({ txBody: txBody(para(run("site", "", '<a:hlinkClick r:id="rIdH"/>'))) }),
        { slide: { rels: [{ id: "rIdH", type: "hyperlink", target, external: true }] } },
      );
      const shape = elements[0];
      expect(shape?.type === "shape" ? shape.text?.paragraphs[0]?.runs[0]?.link : "no shape").toBe(
        undefined,
      );
      expect(codes).toEqual(["import/link-dropped /slides/0/elements/0"]);
    }
  });
});
