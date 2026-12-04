/**
 * 01-canonical.md, "Критерии приёмки": one violating document per row of the
 * "Ограничения" table, with the expected code and path.
 */
import { describe, expect, it } from "vitest";
import type { DiagnosticCode } from "../../src/diagnostics/codes.ts";
import type { Diagnostic } from "../../src/diagnostics/types.ts";
import { validate } from "../../src/validate.ts";
import { canonicalExampleDeck } from "../support/spec_examples.ts";

/** Mutable view of the spec example for building violations. */
type Doc = ReturnType<typeof canonicalExampleDeck> & Record<string, unknown>;
// The example: e1 title shape, e2 image, e3 body shape with two paragraphs.
const TITLE = "/slides/0/elements/0";
const IMAGE = "/slides/0/elements/1";
const BODY = "/slides/0/elements/2";
const RUN = `${TITLE}/text/paragraphs/0/runs/0`;
const ASSET = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";

/* eslint-disable @typescript-eslint/no-explicit-any -- documents are mutated freely to build violations */
const el = (d: Doc, i: number): any => d.slides[0]!.elements[i];
const run = (d: Doc): any => el(d, 0).text.paragraphs[0].runs[0];
const para = (d: Doc): any => el(d, 2).text.paragraphs[0];
/** A copy of the body shape without text, role and slot: a plain rectangle. */
const plainRect = (d: Doc, id: string): any => {
  const { text: _t, role: _r, slot: _s, ...rest } = el(d, 2);
  return { ...rest, id };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

function violate(mutate: (d: Doc) => void): Diagnostic[] {
  const doc = canonicalExampleDeck() as Doc;
  mutate(doc);
  return validate(doc).diagnostics;
}

function expectDiagnostic(diagnostics: Diagnostic[], code: DiagnosticCode, path: string): void {
  expect(diagnostics).toContainEqual(expect.objectContaining({ code, path }));
}

interface Row {
  name: string;
  mutate: (d: Doc) => void;
  code: DiagnosticCode;
  path: string;
}

const errorRows: Row[] = [
  // Точность чисел
  {
    name: "length precision 0.01",
    mutate: (d) => (el(d, 0).x = 48.005),
    code: "schema/invalid-value",
    path: `${TITLE}/x`,
  },
  {
    name: "font size precision",
    mutate: (d) => (run(d).size = 30.001),
    code: "schema/invalid-value",
    path: `${RUN}/size`,
  },
  {
    name: "rotation precision",
    mutate: (d) => (el(d, 0).rotation = 10.005),
    code: "schema/invalid-value",
    path: `${TITLE}/rotation`,
  },
  {
    name: "opacity precision",
    mutate: (d) => (el(d, 1).opacity = 0.555),
    code: "schema/invalid-value",
    path: `${IMAGE}/opacity`,
  },
  {
    name: "lineSpacing precision",
    mutate: (d) => (para(d).lineSpacing = 1.155),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/lineSpacing`,
  },
  {
    name: "crop precision 0.0001",
    mutate: (d) => (el(d, 1).crop.l = 0.11965),
    code: "schema/invalid-value",
    path: `${IMAGE}/crop/l`,
  },
  // Size
  {
    name: "Size.w below 72",
    mutate: (d) => (d.size.w = 71.99),
    code: "schema/invalid-value",
    path: "/size/w",
  },
  {
    name: "Size.h above 4032",
    mutate: (d) => (d.size.h = 4032.01),
    code: "schema/invalid-value",
    path: "/size/h",
  },
  // x, y, w, h
  {
    name: "x below -100000",
    mutate: (d) => (el(d, 0).x = -100000.01),
    code: "schema/invalid-value",
    path: `${TITLE}/x`,
  },
  {
    name: "y above 100000",
    mutate: (d) => (el(d, 0).y = 100000.01),
    code: "schema/invalid-value",
    path: `${TITLE}/y`,
  },
  {
    name: "w negative",
    mutate: (d) => (el(d, 0).w = -1),
    code: "schema/invalid-value",
    path: `${TITLE}/w`,
  },
  {
    name: "h above 100000",
    mutate: (d) => (el(d, 0).h = 100000.01),
    code: "schema/invalid-value",
    path: `${TITLE}/h`,
  },
  {
    name: "w zero outside line",
    mutate: (d) => (el(d, 0).w = 0),
    code: "schema/geometry-constraint",
    path: `${TITLE}/w`,
  },
  // rotation, opacity, stroke, run size, lineSpacing
  {
    name: "rotation 360",
    mutate: (d) => (el(d, 0).rotation = 360),
    code: "schema/invalid-value",
    path: `${TITLE}/rotation`,
  },
  {
    name: "rotation negative",
    mutate: (d) => (el(d, 0).rotation = -1),
    code: "schema/invalid-value",
    path: `${TITLE}/rotation`,
  },
  {
    name: "opacity 0",
    mutate: (d) => (el(d, 0).fill = { color: "#000000", opacity: 0 }),
    code: "schema/invalid-value",
    path: `${TITLE}/fill/opacity`,
  },
  {
    name: "opacity above 1",
    mutate: (d) => (el(d, 1).opacity = 1.01),
    code: "schema/invalid-value",
    path: `${IMAGE}/opacity`,
  },
  {
    name: "stroke width 0",
    mutate: (d) => (el(d, 0).stroke = { color: "#000000", width: 0 }),
    code: "schema/invalid-value",
    path: `${TITLE}/stroke/width`,
  },
  {
    name: "stroke width above 100",
    mutate: (d) => (el(d, 0).stroke = { color: "#000000", width: 100.01 }),
    code: "schema/invalid-value",
    path: `${TITLE}/stroke/width`,
  },
  {
    name: "Run.size below 1",
    mutate: (d) => (run(d).size = 0.99),
    code: "schema/invalid-value",
    path: `${RUN}/size`,
  },
  {
    name: "Run.size above 400",
    mutate: (d) => (run(d).size = 400.01),
    code: "schema/invalid-value",
    path: `${RUN}/size`,
  },
  {
    name: "lineSpacing below 0.5",
    mutate: (d) => (para(d).lineSpacing = 0.49),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/lineSpacing`,
  },
  {
    name: "lineSpacing above 3",
    mutate: (d) => (para(d).lineSpacing = 3.01),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/lineSpacing`,
  },
  // D7: Paragraph.spaceBefore, spaceAfter 0–1584 (decision I33)
  {
    name: "D7: spaceBefore above 1584",
    mutate: (d) => (para(d).spaceBefore = 1584.01),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/spaceBefore`,
  },
  {
    name: "D7: spaceAfter negative",
    mutate: (d) => (para(d).spaceAfter = -0.01),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/spaceAfter`,
  },
  {
    name: "D7: spaceAfter above 1584",
    mutate: (d) => (para(d).spaceAfter = 1585),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/spaceAfter`,
  },
  // Run.font
  {
    name: "font empty",
    mutate: (d) => (run(d).font = ""),
    code: "schema/invalid-value",
    path: `${RUN}/font`,
  },
  {
    name: "font longer than 64",
    mutate: (d) => (run(d).font = "A".repeat(65)),
    code: "schema/invalid-value",
    path: `${RUN}/font`,
  },
  {
    name: "font with forbidden character",
    mutate: (d) => (run(d).font = "Arial<script>"),
    code: "schema/invalid-value",
    path: `${RUN}/font`,
  },
  // Run.text
  {
    name: "Run.text longer than 100000",
    mutate: (d) => (run(d).text = "a".repeat(100_001)),
    code: "schema/invalid-value",
    path: `${RUN}/text`,
  },
  // Characters of any string
  {
    name: "control character in Run.text",
    mutate: (d) => (run(d).text = "a\u0007b"),
    code: "schema/invalid-value",
    path: `${RUN}/text`,
  },
  {
    name: "carriage return in Run.text",
    mutate: (d) => (run(d).text = "a\rb"),
    code: "schema/invalid-value",
    path: `${RUN}/text`,
  },
  {
    name: "C1 control in notes",
    mutate: (d) => (d.slides[0]!.notes = "a\u0085b"),
    code: "schema/invalid-value",
    path: "/slides/0/notes",
  },
  {
    name: "lone surrogate in Run.text",
    mutate: (d) => (run(d).text = "a\uD800b"),
    code: "schema/invalid-value",
    path: `${RUN}/text`,
  },
  {
    name: "U+FFFE in alt",
    mutate: (d) => (el(d, 1).alt = "a￾"),
    code: "schema/invalid-value",
    path: `${IMAGE}/alt`,
  },
  {
    name: "U+FFFF in alt",
    mutate: (d) => (el(d, 1).alt = "a￿"),
    code: "schema/invalid-value",
    path: `${IMAGE}/alt`,
  },
  {
    name: "newline outside Run.text and notes",
    mutate: (d) => (el(d, 1).alt = "a\nb"),
    code: "schema/invalid-value",
    path: `${IMAGE}/alt`,
  },
  {
    name: "tab outside Run.text and notes",
    mutate: (d) => (el(d, 1).alt = "a\tb"),
    code: "schema/invalid-value",
    path: `${IMAGE}/alt`,
  },
  // Link.url
  {
    name: "url longer than 2048",
    mutate: (d) => (run(d).link = { url: `https://e.com/${"a".repeat(2048)}` }),
    code: "schema/invalid-value",
    path: `${RUN}/link/url`,
  },
  {
    name: "url with javascript scheme",
    mutate: (d) => (run(d).link = { url: "javascript:alert(1)" }),
    code: "schema/invalid-value",
    path: `${RUN}/link/url`,
  },
  {
    name: "url with control character",
    mutate: (d) => (run(d).link = { url: "https://e.com/\u0001" }),
    code: "schema/invalid-value",
    path: `${RUN}/link/url`,
  },
  // Link.slide
  {
    name: "link to missing slide",
    mutate: (d) => (run(d).link = { slide: "s9" }),
    code: "schema/dangling-link",
    path: `${RUN}/link/slide`,
  },
  {
    name: "image link to missing slide",
    mutate: (d) => (el(d, 1).link = { slide: "s2" }),
    code: "schema/dangling-link",
    path: `${IMAGE}/link/slide`,
  },
  // Slide.notes
  {
    name: "notes longer than 100000",
    mutate: (d) => (d.slides[0]!.notes = "a".repeat(100_001)),
    code: "schema/invalid-value",
    path: "/slides/0/notes",
  },
  // Labels
  {
    name: "template with space",
    mutate: (d) => (d.template = "my template"),
    code: "schema/invalid-value",
    path: "/template",
  },
  {
    name: "layout longer than 64",
    mutate: (d) => (d.slides[0]!.layout = "a".repeat(65)),
    code: "schema/invalid-value",
    path: "/slides/0/layout",
  },
  {
    name: "slot empty",
    mutate: (d) => (el(d, 0).slot = ""),
    code: "schema/invalid-value",
    path: `${TITLE}/slot`,
  },
  {
    name: "slot with Cyrillic letters",
    mutate: (d) => (el(d, 0).slot = "заголовок"),
    code: "schema/invalid-value",
    path: `${TITLE}/slot`,
  },
  // Counts
  {
    name: "more than 2000 slides",
    mutate: (d) => {
      d.slides = Array.from({ length: 2001 }, (_, i) => ({
        id: `s${i + 1}`,
        background: { color: "#FFFFFF" },
        elements: [],
      }));
      d.assets = {};
    },
    code: "schema/invalid-value",
    path: "/slides",
  },
  {
    name: "more than 5000 elements on a slide",
    mutate: (d) => {
      d.slides[0]!.elements = Array.from({ length: 5001 }, (_, i) => plainRect(d, `e${i + 1}`));
    },
    code: "schema/invalid-value",
    path: "/slides/0/elements",
  },
  // paragraphs, runs
  {
    name: "empty paragraphs",
    mutate: (d) => (el(d, 0).text.paragraphs = []),
    code: "schema/invalid-value",
    path: `${TITLE}/text/paragraphs`,
  },
  {
    name: "empty runs",
    mutate: (d) => (para(d).runs = []),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/runs`,
  },
  // Ids
  {
    name: "duplicate slide id",
    mutate: (d) => d.slides.push({ id: "s1", background: { color: "#FFFFFF" }, elements: [] }),
    code: "schema/duplicate-id",
    path: "/slides/1/id",
  },
  {
    name: "duplicate element id on one slide",
    mutate: (d) => (el(d, 2).id = "e1"),
    code: "schema/duplicate-id",
    path: `${BODY}/id`,
  },
  {
    name: "duplicate element id across slides",
    mutate: (d) =>
      d.slides.push({ id: "s2", background: { color: "#FFFFFF" }, elements: [plainRect(d, "e1")] }),
    code: "schema/duplicate-id",
    path: "/slides/1/elements/0/id",
  },
  {
    name: "malformed slide id",
    mutate: (d) => (d.slides[0]!.id = "s01"),
    code: "schema/invalid-value",
    path: "/slides/0/id",
  },
  {
    name: "malformed element id",
    mutate: (d) => (el(d, 0).id = "e0"),
    code: "schema/invalid-value",
    path: `${TITLE}/id`,
  },
  // Assets
  {
    name: "unknown asset in element",
    mutate: (d) => (el(d, 1).asset = "0".repeat(32)),
    code: "schema/unknown-asset",
    path: `${IMAGE}/asset`,
  },
  {
    name: "unknown asset in background",
    mutate: (d) => (d.slides[0]!.background = { image: "f".repeat(32) }),
    code: "schema/unknown-asset",
    path: "/slides/0/background/image",
  },
  // slot
  {
    name: "duplicate slot",
    mutate: (d) => (el(d, 2).slot = "title"),
    code: "schema/duplicate-slot",
    path: `${BODY}/slot`,
  },
  // Colors
  {
    name: "lower-case color",
    mutate: (d) => (run(d).color = "#1f2933"),
    code: "schema/invalid-value",
    path: `${RUN}/color`,
  },
  {
    name: "short color",
    mutate: (d) => (d.slides[0]!.background = { color: "#FFF" }),
    code: "schema/invalid-value",
    path: "/slides/0/background/color",
  },
  // Paragraph.level
  {
    name: "level without list",
    mutate: (d) => (el(d, 0).text.paragraphs[0].level = 1),
    code: "schema/invalid-value",
    path: `${TITLE}/text/paragraphs/0/level`,
  },
  {
    name: "level above 8",
    mutate: (d) => (para(d).level = 9),
    code: "schema/invalid-value",
    path: `${BODY}/text/paragraphs/0/level`,
  },
];

describe("01: constraint violations", () => {
  it.each(errorRows)("01: $name → $code at $path", ({ mutate, code, path }) => {
    const diagnostics = violate(mutate);
    expectDiagnostic(diagnostics, code, path);
    expect(validate(canonicalExampleDeck()).ok).toBe(true);
  });

  it("01: every violation fails validate", () => {
    for (const row of errorRows) {
      const doc = canonicalExampleDeck() as Doc;
      row.mutate(doc);
      expect(validate(doc).ok, row.name).toBe(false);
    }
  });
});

describe("01: warnings", () => {
  it("01: element entirely off the slide is a warning", () => {
    const doc = canonicalExampleDeck() as Doc;
    el(doc, 0).x = 960;
    const result = validate(doc);
    expect(result.ok).toBe(true);
    expectDiagnostic(result.diagnostics, "schema/element-off-slide", TITLE);
  });

  it("01: element partly on the slide is not off-slide", () => {
    const doc = canonicalExampleDeck() as Doc;
    el(doc, 0).x = 959;
    expect(validate(doc).diagnostics).toEqual([]);
  });

  it("01: rotated element whose bounding box reaches the slide is not off-slide", () => {
    const doc = canonicalExampleDeck() as Doc;
    // A tall bar left of the slide; turned by 90° its bounding box reaches x > 0.
    Object.assign(el(doc, 0), { x: -60, y: 200, w: 10, h: 200, rotation: 90 });
    expect(validate(doc).diagnostics).toEqual([]);
    Object.assign(el(doc, 0), { rotation: 0 });
    expect(validate(doc).diagnostics.map((d) => d.code)).toEqual(["schema/element-off-slide"]);
  });

  it("01: manifest entry without references is a warning", () => {
    const doc = canonicalExampleDeck() as Doc;
    const orphan = "a".repeat(32);
    doc.assets[orphan] = { type: "image/gif", bytes: 10, width: 1, height: 1 };
    const result = validate(doc);
    expect(result.ok).toBe(true);
    expectDiagnostic(result.diagnostics, "schema/orphan-asset", `/assets/${orphan}`);
  });
});

describe("01: accepted edge values", () => {
  const accepted: { name: string; mutate: (d: Doc) => void }[] = [
    { name: "floating point noise within tolerance", mutate: (d) => (el(d, 0).x = 0.1 + 0.2) },
    {
      name: "Size bounds",
      mutate: (d) => Object.assign(d, { size: { w: 72, h: 4032 }, slides: [], assets: {} }),
    },
    { name: "rotation 359.99", mutate: (d) => (el(d, 0).rotation = 359.99) },
    {
      name: "opacity 0.01 and 1",
      mutate: (d) => (el(d, 0).fill = { color: "#000000", opacity: 0.01 }),
    },
    { name: "newline and tab in Run.text", mutate: (d) => (run(d).text = "a\n\tb") },
    { name: "newline in notes", mutate: (d) => (d.slides[0]!.notes = "a\nb\tc") },
    { name: "astral characters", mutate: (d) => (run(d).text = "😀 漢字") },
    {
      name: "font with letters of any script",
      mutate: (d) => (run(d).font = "Noto Sans CJK JP 漢"),
    },
    {
      name: "upper-case URL scheme",
      mutate: (d) => (run(d).link = { url: "HTTPS://EXAMPLE.COM" }),
    },
    { name: "mailto link", mutate: (d) => (run(d).link = { url: "mailto:a@b.c" }) },
    { name: "slide link", mutate: (d) => (run(d).link = { slide: "s1" }) },
    { name: "empty run text", mutate: (d) => (run(d).text = "") },
    { name: "level 8 with list", mutate: (d) => (para(d).level = 8) },
    {
      name: "D7: spaceBefore 0 and spaceAfter 1584",
      mutate: (d) => Object.assign(para(d), { spaceBefore: 0, spaceAfter: 1584 }),
    },
    { name: "image as background", mutate: (d) => (d.slides[0]!.background = { image: ASSET }) },
  ];
  it.each(accepted)("01: accepts $name", ({ mutate }) => {
    const doc = canonicalExampleDeck() as Doc;
    mutate(doc);
    const result = validate(doc);
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
