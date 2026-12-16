/** Helpers in `src/tools/support/` that several tools share. */
import { describe, expect, it } from "vitest";
import { ToolError } from "../src/errors.ts";
import { decodeBase64 } from "../src/tools/support/bytes.ts";
import { capDiagnostics } from "../src/tools/support/diagnostics.ts";
import { defaultExportFileName, exportFileName } from "../src/tools/support/export_name.ts";
import { changedSlides, referencedAssets } from "../src/tools/support/outline.ts";
import { fitPage } from "../src/tools/support/page.ts";
import { fitMutationResult } from "../src/tools/support/truncate.ts";
import { toBase64 } from "./support/fixtures.ts";

const d = (severity: "error" | "warning" | "info", n: number) =>
  ({ code: "text/overflow", severity, message: `${severity} ${n}` }) as const;

describe("capDiagnostics", () => {
  it("keeps everything up to the limit, as is", () => {
    const list = [d("info", 1), d("error", 2)];
    expect(capDiagnostics(list, 2)).toEqual({ diagnostics: list });
  });

  it("keeps errors, then warnings, then infos, each in its order, and counts the rest", () => {
    const list = [
      d("info", 1),
      d("warning", 2),
      d("error", 3),
      d("info", 4),
      d("error", 5),
      d("warning", 6),
    ];
    const capped = capDiagnostics(list, 4);
    expect(capped.diagnostics.map((x) => x.message)).toEqual([
      "error 3",
      "error 5",
      "warning 2",
      "warning 6",
    ]);
    expect(capped.diagnosticsOmitted).toBe(2);
  });
});

describe("fitMutationResult", () => {
  const value = () => ({
    deckId: "d_x",
    slides: Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, text: "x".repeat(50) })),
    diagnostics: Array.from({ length: 10 }, (_, i) => d("info", i)),
    diagnosticsOmitted: 3,
    created: Array.from({ length: 50 }, (_, i) => ({ op: i, slide: `s${i}`, elements: [] })),
    removedSlides: ["s100", "s101"],
  });

  it("returns the value itself when it fits", () => {
    const v = value();
    expect(fitMutationResult(v, 1_000_000)).toBe(v);
  });

  it("shortens slides first, then diagnostics, created, removedSlides, with counters", () => {
    const fitted = fitMutationResult(value(), 3000);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3000);
    expect(fitted.slides.length).toBeLessThan(50);
    expect(fitted).toMatchObject({ slidesOmitted: 50 - fitted.slides.length });
    const tiny = fitMutationResult(value(), 120);
    expect(tiny.slides).toEqual([]);
    expect(tiny.diagnostics).toEqual([]);
    expect(tiny).toMatchObject({
      slidesOmitted: 50,
      diagnosticsOmitted: 13,
      createdOmitted: 50 - tiny.created.length,
    });
    const none = fitMutationResult(value(), 10);
    expect(none).toMatchObject({
      slides: [],
      diagnostics: [],
      created: [],
      removedSlides: [],
      removedSlidesOmitted: 2,
    });
  });
});

describe("decodeBase64", () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);

  it("decodes standard padded base64", () => {
    expect(decodeBase64(toBase64(bytes), 100)).toEqual(bytes);
    expect(decodeBase64("", 100)).toEqual(new Uint8Array());
  });

  it.each([" AAAA", "AA AA", "AAAA\n", "AA-_", "AAA", "A===", "AAAA=", "AA=A", "A=AA", "=AAA"])(
    "rejects %j as mcp/invalid-arguments with data.reason",
    (text) => {
      expect(() => decodeBase64(text, 100)).toThrow(
        expect.objectContaining({
          code: "mcp/invalid-arguments",
          diagnostics: [expect.objectContaining({ path: "/base64", data: { reason: "base64" } })],
        }),
      );
    },
  );

  it("checks a large string in linear time, without a stack overflow", () => {
    const size = 8 * 1024 * 1024;
    const big = new Uint8Array(size);
    for (let i = 0; i < size; i++) big[i] = i % 251;
    const text = toBase64(big);
    expect(decodeBase64(text, size)).toEqual(big);
    expect(() => decodeBase64(`${text.slice(0, -4)}AA A`, size)).toThrow(
      expect.objectContaining({ code: "mcp/invalid-arguments" }),
    );
  });

  it("rejects more than maxBytes before decoding", () => {
    let error: unknown;
    try {
      decodeBase64("A".repeat(4000), 100);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ToolError);
    expect(error).toMatchObject({ code: "mcp/limit-exceeded", data: { limit: "maxInlineBytes" } });
    expect(() => decodeBase64(toBase64(new Uint8Array(101)), 100)).toThrow(
      expect.objectContaining({ code: "mcp/limit-exceeded" }),
    );
    expect(decodeBase64(toBase64(new Uint8Array(100)), 100)).toHaveLength(100);
  });
});

describe("export names", () => {
  it("writes the extension once and checks the name", () => {
    expect(exportFileName("Отчёт Q3")).toBe("Отчёт Q3.pptx");
    expect(exportFileName("report.PPTX")).toBe("report.pptx");
    expect(exportFileName("deck.zip")).toBe("deck.zip.pptx");
    for (const bad of [
      "a/b",
      "a\\b",
      ".hidden",
      "trailing.",
      "trailing ",
      "NUL",
      "com1",
      "x".repeat(101),
      "tab\t",
      "NUL.x",
      "nul.tar.gz",
      "CON .x",
      "AUX   ",
      "COM¹",
      "lpt².x",
      "LPT³",
      "LPT0",
      "com0.x",
      "字".repeat(67),
      "𝐀".repeat(51),
    ]) {
      expect(() => exportFileName(bad), bad).toThrow(
        expect.objectContaining({
          code: "mcp/invalid-arguments",
          diagnostics: [
            expect.objectContaining({ path: "/name", data: { reason: expect.any(String) } }),
          ],
        }),
      );
    }
    for (const good of [
      "x".repeat(100),
      "字".repeat(66),
      "𝐀".repeat(50),
      "CONSOLE",
      "COM10",
      "NULL.x",
      "x.NUL",
    ]) {
      expect(exportFileName(good), good).toBe(`${good}.pptx`);
    }
  });

  it("cuts the default name to 100 code points and 200 UTF-8 bytes, never inside a code point", () => {
    const bytes = (text: string) => new TextEncoder().encode(text).length;
    const cjk = defaultExportFileName("字".repeat(100), "d_1");
    expect(cjk).toBe(`${"字".repeat(66)}.pptx`);
    expect(bytes(cjk.slice(0, -5))).toBeLessThanOrEqual(200);
    expect(defaultExportFileName("𝐀".repeat(60), "d_1")).toBe(`${"𝐀".repeat(50)}.pptx`);
    expect(defaultExportFileName(`${"x".repeat(99)}字字`, "d_1")).toBe(`${"x".repeat(99)}字.pptx`);
    for (const title of ["NUL.tar", "con", "LPT0. x", "aux .x", "COM²"]) {
      expect(defaultExportFileName(title, "d_1"), title).toBe("deck-d_1.pptx");
    }
    expect(defaultExportFileName("COM¹ report", "d_1")).toBe("COM¹ report.pptx");
  });

  it("builds the default name from the title", () => {
    expect(defaultExportFileName("Итоги квартала: 2026/Q3", "d_1")).toBe(
      "Итоги квартала- 2026-Q3.pptx",
    );
    expect(defaultExportFileName("  .Plan.  ", "d_1")).toBe("Plan.pptx");
    expect(defaultExportFileName(undefined, "d_1")).toBe("deck-d_1.pptx");
    expect(defaultExportFileName("???", "d_1")).toBe("deck-d_1.pptx");
    expect(defaultExportFileName("x".repeat(150), "d_1")).toBe(`${"x".repeat(100)}.pptx`);
  });
});

describe("fitPage", () => {
  const items = Array.from({ length: 10 }, (_, i) => `item-${i}`);
  const build = (page: string[], nextOffset: number | undefined) => ({ page, nextOffset });

  it("takes limit items from start and names the next offset while items remain", () => {
    expect(fitPage(items, { start: 2, limit: 3, maxChars: 1000 }, build)).toEqual({
      page: ["item-2", "item-3", "item-4"],
      nextOffset: 5,
    });
    expect(fitPage(items, { start: 8, limit: 3, maxChars: 1000 }, build)).toEqual({
      page: ["item-8", "item-9"],
      nextOffset: undefined,
    });
    expect(fitPage(items, { start: 10, limit: 3, maxChars: 1000 }, build)).toEqual({
      page: [],
      nextOffset: undefined,
    });
  });

  it("stops before the item that does not fit, and fails when not even one fits", () => {
    const fitted = fitPage(items, { start: 0, limit: 10, maxChars: 60 }, build);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(60);
    expect(fitted.page.length).toBeGreaterThan(0);
    expect(fitted.nextOffset).toBe(fitted.page.length);
    try {
      fitPage(items, { start: 0, limit: 10, maxChars: 20 }, build);
      expect.fail("fitPage did not throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ToolError);
      expect((error as ToolError).code).toBe("mcp/limit-exceeded");
      expect((error as ToolError).data).toEqual({ limit: "maxResultChars" });
    }
  });
});

describe("outline helpers", () => {
  it("finds changed and removed slides", () => {
    const slide = (id: string, notes?: string) => ({
      id,
      background: { color: "#FFFFFF" },
      elements: [],
      ...(notes ? { notes } : {}),
    });
    const before = { slides: [slide("s1"), slide("s2"), slide("s3")] };
    const after = { slides: [slide("s4"), slide("s1"), slide("s3", "new")] };
    expect(changedSlides(before as never, after as never)).toEqual({
      changed: ["s4", "s3"],
      removed: ["s2"],
    });
  });

  it("collects referenced assets", () => {
    const a = "a".repeat(32);
    const b = "b".repeat(32);
    const assets = {
      [a]: { type: "image/png", width: 1, height: 1 },
      [b]: { type: "image/png", width: 2, height: 2 },
    };
    expect(Object.keys(referencedAssets(assets, [{ background: { image: b } }]))).toEqual([b]);
    expect(Object.keys(referencedAssets(assets, [{ slots: { image: { asset: a } } }]))).toEqual([
      a,
    ]);
  });
});
