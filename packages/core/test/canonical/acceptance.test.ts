/**
 * 01-canonical.md, 09-extensibility.md and 10-diagnostics.md acceptance criteria for
 * validate, normalize and createDeck.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDeck, normalize, validate } from "../../src/index.ts";
import type { Deck } from "../../src/schema/deck.ts";
import { FORMAT_VERSION } from "../../src/schema/version.ts";
import { arbDeck } from "../support/arbitraries.ts";
import { canonicalExampleDeck, canonicalExampleRaw } from "../support/spec_examples.ts";

describe("01: spec example", () => {
  it("01: example passes validate without diagnostics and is unchanged by normalize", () => {
    const deck = canonicalExampleDeck();
    const result = validate(deck);
    expect(result).toEqual({ ok: true, value: deck, diagnostics: [] });
    expect(normalize(deck)).toEqual(deck);
  });

  it("01: validate returns the input as it came, without normalizing", () => {
    const deck = canonicalExampleDeck();
    const slide = deck.slides[0]!;
    slide.elements[0] = { ...slide.elements[0]!, rotation: 0, flipH: false } as never;
    const result = validate(deck);
    expect(result.ok && result.value).toBe(deck);
    expect(result.ok && result.value.slides[0]!.elements[0]).toMatchObject({
      rotation: 0,
      flipH: false,
    });
  });
});

/** Every object node of a JSON value with its JSON Pointer. */
function objectPaths(value: unknown, path = ""): { path: string; node: Record<string, unknown> }[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => objectPaths(v, `${path}/${i}`));
  if (typeof value !== "object" || value === null) return [];
  const node = value as Record<string, unknown>;
  return [
    { path, node },
    ...Object.entries(node).flatMap(([k, v]) => objectPaths(v, `${path}/${k}`)),
  ];
}

describe("01: unknown fields", () => {
  const paths = objectPaths(canonicalExampleDeck())
    .map((p) => p.path)
    // Manifest keys are asset ids: an extra key there is an invalid id, not a field.
    .filter((p) => p !== "/assets");

  it.each(paths.map((p) => ({ at: p === "" ? "/" : p, path: p })))(
    "01: unknown field at $at is schema/unknown-field",
    ({ path }) => {
      const deck = canonicalExampleDeck();
      const target = objectPaths(deck).find((p) => p.path === path)!.node;
      target.inventedField = true;
      const result = validate(deck);
      expect(result.ok).toBe(false);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({ code: "schema/unknown-field", path: `${path}/inventedField` }),
      ]);
    },
  );

  it("01: stroke dash is not part of release 0.1", () => {
    const deck = canonicalExampleDeck();
    Object.assign(deck.slides[0]!.elements[0]!, {
      stroke: { color: "#000000", width: 1, dash: "dash" },
    });
    expect(validate(deck).diagnostics).toEqual([
      expect.objectContaining({
        code: "schema/unknown-field",
        path: "/slides/0/elements/0/stroke/dash",
      }),
    ]);
  });

  it("01: geometries other than rect and element types table and chart are rejected in 0.1", () => {
    const deck = canonicalExampleDeck();
    Object.assign(deck.slides[0]!.elements[0]!, { geometry: "ellipse" });
    Object.assign(deck.slides[0]!.elements[1]!, { type: "table" });
    expect(validate(deck).diagnostics).toEqual([
      expect.objectContaining({
        code: "schema/invalid-value",
        path: "/slides/0/elements/0/geometry",
      }),
      expect.objectContaining({ code: "schema/invalid-value", path: "/slides/0/elements/1/type" }),
    ]);
  });
});

describe("01: structural codes", () => {
  it("01: missing required field is schema/missing-field", () => {
    const deck = canonicalExampleDeck() as Partial<Deck>;
    delete deck.size;
    const element = deck.slides![0]!.elements[0] as Partial<Record<string, unknown>>;
    delete element.geometry;
    delete element.type;
    expect(validate(deck).diagnostics).toEqual([
      expect.objectContaining({ code: "schema/missing-field", path: "/size" }),
      expect.objectContaining({ code: "schema/missing-field", path: "/slides/0/elements/0/type" }),
    ]);
  });

  it("01: wrong type is schema/invalid-type", () => {
    const deck = canonicalExampleDeck() as unknown as Record<string, unknown>;
    deck.slides = "none";
    deck.size = { w: "960", h: 540 };
    expect(validate(deck).diagnostics).toEqual([
      expect.objectContaining({ code: "schema/invalid-type", path: "/size/w" }),
      expect.objectContaining({ code: "schema/invalid-type", path: "/slides" }),
    ]);
  });

  it("01: non-object input is schema/invalid-type at the root", () => {
    for (const input of [null, 42, "deck", [], undefined]) {
      const result = validate(input);
      expect(result.ok).toBe(false);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({ code: "schema/invalid-type", path: "" }),
      ]);
    }
  });

  it("01: malformed manifest key is schema/invalid-value at the key", () => {
    const deck = canonicalExampleDeck();
    deck.assets["NOT-AN-ID"] = { type: "image/png", bytes: 1, width: 1, height: 1 };
    expect(validate(deck).diagnostics).toEqual([
      expect.objectContaining({ code: "schema/invalid-value", path: "/assets/NOT-AN-ID" }),
    ]);
  });
});

describe("09: format versions", () => {
  it.each(["1.0", "1.1", "2.0", "0.2", "0.0"])(
    "09: version %s is rejected with schema/unsupported-version",
    (version) => {
      const deck = { ...canonicalExampleDeck(), version };
      expect(validate(deck)).toEqual({
        ok: false,
        diagnostics: [
          expect.objectContaining({ code: "schema/unsupported-version", path: "/version" }),
        ],
      });
    },
  );

  it("09: the spec example as written (version 1.0) is rejected by this pre-1.0 reader", () => {
    expect(validate(canonicalExampleRaw()).diagnostics.map((d) => d.code)).toEqual([
      "schema/unsupported-version",
    ]);
  });

  it("09: malformed or missing version is a schema error, not unsupported-version", () => {
    const { version: _v, ...noVersion } = canonicalExampleDeck();
    expect(validate(noVersion).diagnostics).toEqual([
      expect.objectContaining({ code: "schema/missing-field", path: "/version" }),
    ]);
    expect(validate({ ...canonicalExampleDeck(), version: "v1" }).diagnostics).toEqual([
      expect.objectContaining({ code: "schema/invalid-value", path: "/version" }),
    ]);
    expect(validate({ ...canonicalExampleDeck(), version: 1 }).diagnostics).toEqual([
      expect.objectContaining({ code: "schema/invalid-type", path: "/version" }),
    ]);
  });
});

describe("10: result invariants", () => {
  it("10: every schema error has a path and ok iff there is no error; validate never throws", () => {
    const base = canonicalExampleDeck();
    const mutated = fc.oneof(
      fc.anything(),
      fc.jsonValue(),
      // Random field replaced somewhere in the example.
      fc
        .tuple(
          fc.constantFrom(...objectPaths(base).map((p) => p.path)),
          fc.string(),
          fc.jsonValue(),
        )
        .map(([path, key, value]) => {
          const deck = canonicalExampleDeck();
          objectPaths(deck).find((p) => p.path === path)!.node[key] = value;
          return deck;
        }),
    );
    fc.assert(
      fc.property(mutated, (input) => {
        const result = validate(input);
        const errors = result.diagnostics.filter((d) => d.severity === "error");
        expect(result.ok).toBe(errors.length === 0);
        for (const d of result.diagnostics) {
          if (d.code.startsWith("schema/") && d.severity === "error")
            expect(typeof d.path).toBe("string");
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("01: normal form", () => {
  it("01: normalize(normalize(d)) deeply equals normalize(d) for random valid decks", () => {
    fc.assert(
      fc.property(arbDeck(), (deck) => {
        expect(validate(deck).ok).toBe(true);
        const once = normalize(deck);
        expect(normalize(once)).toEqual(once);
        expect(validate(once).ok).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("01: normalize is pure: the input is not mutated", () => {
    fc.assert(
      fc.property(arbDeck(), (deck) => {
        const copy = structuredClone(deck);
        normalize(deck);
        expect(deck).toEqual(copy);
      }),
      { numRuns: 50 },
    );
  });

  it("01: rule 1 removes floating point noise", () => {
    const deck = canonicalExampleDeck();
    Object.assign(deck.slides[0]!.elements[0]!, { x: 0.1 + 0.2, y: 40.000000000001 });
    Object.assign(deck.slides[0]!.elements[1]!, {
      crop: { l: 0.1196000000001, t: 0, r: 0.1196, b: 0 },
    });
    const element = normalize(deck).slides[0]!.elements;
    expect(element[0]).toMatchObject({ x: 0.3, y: 40 });
    expect(element[1]).toMatchObject({ crop: { l: 0.1196, t: 0, r: 0.1196, b: 0 } });
  });

  it("01: rule 1 also rounds computed values that have not passed validate", () => {
    const deck = canonicalExampleDeck();
    Object.assign(deck.slides[0]!.elements[0]!, { w: 864.12345, rotation: 12.3456 });
    expect(normalize(deck).slides[0]!.elements[0]).toMatchObject({ w: 864.12, rotation: 12.35 });
  });

  it("01: rule 2 brings rotation into [0, 360)", () => {
    const deck = canonicalExampleDeck();
    const at = (rotation: number) => {
      Object.assign(deck.slides[0]!.elements[1]!, { rotation });
      return normalize(deck).slides[0]!.elements[1]!;
    };
    expect(at(-90)).toMatchObject({ rotation: 270 });
    expect(at(450)).toMatchObject({ rotation: 90 });
    expect(at(359.999)).not.toHaveProperty("rotation");
    expect(at(720)).not.toHaveProperty("rotation");
  });

  it("01: rule 3 upper-cases colors", () => {
    const deck = canonicalExampleDeck();
    deck.slides[0]!.background = { color: "#ffaa00" };
    const run = (
      deck.slides[0]!.elements[0] as { text: { paragraphs: { runs: { color: string }[] }[] } }
    ).text.paragraphs[0]!.runs[0]!;
    run.color = "#abcdef";
    const out = normalize(deck);
    expect(out.slides[0]!.background).toEqual({ color: "#FFAA00" });
    expect(JSON.stringify(out)).toContain('"color":"#ABCDEF"');
  });

  it("01: rule 4 removes optional fields equal to their default, keeps required nested fields", () => {
    const deck = canonicalExampleDeck();
    const shape = deck.slides[0]!.elements[0]! as Record<string, unknown>;
    Object.assign(shape, {
      rotation: 0,
      flipH: false,
      flipV: false,
      fill: { color: "#000000", opacity: 1 },
      stroke: { color: "#000000", width: 1, opacity: 1 },
      text: {
        valign: "top",
        inset: { l: 7.2, t: 3.6, r: 7.2, b: 3.6 },
        wrap: true,
        paragraphs: [
          {
            align: "left",
            lineSpacing: 1,
            spaceBefore: 0,
            spaceAfter: 0,
            list: "bullet",
            level: 0,
            runs: [
              {
                text: "x",
                font: "Arial",
                size: 10,
                color: "#000000",
                bold: false,
                italic: false,
                underline: false,
                strike: false,
              },
            ],
          },
        ],
      },
    });
    Object.assign(deck.slides[0]!.elements[1]!, { crop: { l: 0, t: 0, r: 0, b: 0 }, opacity: 1 });
    const [outShape, outImage] = normalize(deck).slides[0]!.elements;
    expect(outShape).toEqual({
      id: "e1",
      type: "shape",
      geometry: "rect",
      x: 48,
      y: 40,
      w: 864,
      h: 64,
      slot: "title",
      role: "title",
      fill: { color: "#000000" },
      stroke: { color: "#000000", width: 1 },
      text: {
        paragraphs: [
          { list: "bullet", runs: [{ text: "x", font: "Arial", size: 10, color: "#000000" }] },
        ],
      },
    });
    expect(outImage).not.toHaveProperty("crop");
    expect(outImage).not.toHaveProperty("opacity");
    // A crop that is not all zeros keeps its zero sides: they are required inside crop.
    expect(normalize(canonicalExampleDeck()).slides[0]!.elements[1]).toMatchObject({
      crop: { l: 0.1196, t: 0, r: 0.1196, b: 0 },
    });
  });

  it("01: rules 5 and 6 drop unreferenced manifest entries and sort keys", () => {
    const deck = canonicalExampleDeck();
    const used = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";
    const meta = deck.assets[used]!;
    deck.assets = { ["f".repeat(32)]: meta, [used]: meta, ["0".repeat(32)]: meta };
    deck.slides[0]!.background = { image: "0".repeat(32) };
    expect(Object.keys(normalize(deck).assets)).toEqual(["0".repeat(32), used]);
  });

  it("01: rule 7 merges neighbour runs with equal properties and drops empty runs", () => {
    const deck = canonicalExampleDeck();
    const shape = deck.slides[0]!.elements[2]! as {
      text: { paragraphs: { runs: Record<string, unknown>[] }[] };
    };
    const style = { font: "Arial", size: 20, color: "#1F2933" };
    shape.text.paragraphs = [
      {
        runs: [
          { text: "a\n", ...style },
          { text: "", ...style, bold: true },
          { text: "b", ...style, bold: false },
          { text: "c", ...style, bold: true },
          { text: "d", ...style, bold: true },
        ],
      },
      {
        runs: [
          { text: "", ...style },
          { text: "", ...style, italic: true },
        ],
      },
    ];
    const out = normalize(deck).slides[0]!.elements[2] as typeof shape;
    expect(out.text.paragraphs[0]!.runs).toEqual([
      { text: "a\nb", ...style },
      { text: "cd", ...style, bold: true },
    ]);
    // All runs empty: the last one stays (it carries the end-of-paragraph properties).
    expect(out.text.paragraphs[1]!.runs).toEqual([{ text: "", ...style, italic: true }]);
  });

  it("01: normalize keeps ids, order and version", () => {
    const deck = canonicalExampleDeck();
    deck.slides.push({ id: "s7", background: { color: "#000000" }, elements: [] });
    const out = normalize(deck);
    expect(out.version).toBe(FORMAT_VERSION);
    expect(out.slides.map((s) => s.id)).toEqual(["s1", "s7"]);
    expect(out.slides[0]!.elements.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
  });
});

describe("01: createDeck", () => {
  it("01: createDeck returns an empty valid deck of 960×540 by default", () => {
    const deck = createDeck();
    expect(deck).toEqual({
      version: FORMAT_VERSION,
      size: { w: 960, h: 540 },
      assets: {},
      slides: [],
    });
    expect(validate(deck)).toEqual({ ok: true, value: deck, diagnostics: [] });
    expect(normalize(deck)).toEqual(deck);
  });

  it("01: createDeck takes a size", () => {
    expect(createDeck({ size: { w: 720, h: 540 } }).size).toEqual({ w: 720, h: 540 });
  });
});
