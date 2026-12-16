import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDeck } from "../create_deck.ts";
import type { Diagnostic, Result } from "../diagnostics/types.ts";
import type { ImageElement } from "../features/image/schema.ts";
import type { ShapeElement } from "../features/shape/schema.ts";
import { outline } from "../outline.ts";
import type { Deck } from "../schema/deck.ts";
import { FORMAT_VERSION } from "../schema/version.ts";
import { validate } from "../validate.ts";
import example from "../../test/fixtures/spec/04-semantic.example.json" with { type: "json" };
import exampleEdit from "../../test/fixtures/spec/04-semantic.example-edit.json" with { type: "json" };
import { apply, type ApplyContext, type ApplyValue } from "./apply.ts";
import type { Op } from "./ops/schema.ts";
import { defaultTemplate } from "./template/default_template.ts";

const ASSET = "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d";
const PORTRAIT = "0123456789abcdef0123456789abcdef";
const ROTATED = "fedcba9876543210fedcba9876543210";
const assets = {
  [ASSET]: { type: "image/png" as const, bytes: 100, width: 1200, height: 800 },
  [PORTRAIT]: { type: "image/jpeg" as const, bytes: 100, width: 600, height: 900 },
  [ROTATED]: {
    type: "image/jpeg" as const,
    bytes: 100,
    width: 800,
    height: 600,
    orientation: 6 as const,
  },
};
const context: ApplyContext = { template: defaultTemplate, assets };

/** The 04 example without the chart slide (release 0.1: no chart slot kind). */
const exampleOps = () =>
  (structuredClone(example) as Op[]).filter(
    (op) => !("layout" in op && op.layout === "title-chart"),
  );

const run = (deck: Deck, ops: unknown[], ctx: ApplyContext = context) =>
  apply(deck, ops as Op[], ctx);
const value = (result: Result<ApplyValue>): ApplyValue => {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.value;
};
const errors = (result: Result<ApplyValue>) =>
  result.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.path ?? ""}`);
const codes = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.map((d) => `${d.code} ${d.path ?? ""}`);

/** A deck made from the 04 example: s1 title, s2 title-content. */
const exampleDeck = () => value(run(createDeck(), exampleOps())).deck;
/** A deck with an image-text slide s1 (title e1, image e2, body e3). */
const imageDeck = () =>
  value(
    run(createDeck(), [
      {
        op: "addSlide",
        layout: "image-text",
        slots: { title: "Team", image: { asset: ASSET, alt: "Team photo" }, body: "Text" },
      },
    ]),
  ).deck;
const shape = (deck: Deck, s: number, e: number) => deck.slides[s]!.elements[e] as ShapeElement;
/** The title shape of the first slide. */
const title = (deck: Deck) =>
  deck.slides[0]!.elements.find((e) => e.slot === "title") as ShapeElement;

describe("04: apply — the spec example", () => {
  it("04: the example without the chart slide applies to an empty deck without errors and warnings; the result passes validate", () => {
    const result = run(createDeck(), exampleOps());
    expect(result.ok).toBe(true);
    expect(result.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
    const { deck } = value(result);
    expect(validate(deck).diagnostics).toEqual([]);
    expect(deck.version).toBe(FORMAT_VERSION);
    expect(deck.template).toBe("default");
    expect(deck.slides.map((s) => [s.id, s.layout])).toEqual([
      ["s1", "title"],
      ["s2", "title-content"],
    ]);
    expect(deck.slides[1]!.notes).toBe("Начать с выручки.");
  });

  it("04: outline of the result has the slot values of the operations up to Markdown normalization", () => {
    const projection = outline(exampleDeck());
    for (const [i, op] of exampleOps().entries()) {
      expect(projection.slides[i]!.slots).toEqual((op as { slots: unknown }).slots);
    }
  });

  it("04: the follow-up setSlot batch of the example changes the title", () => {
    const result = run(exampleDeck(), exampleEdit);
    expect(result.diagnostics).toEqual([]);
    expect(outline(value(result).deck).slides[1]!.slots!.title).toBe("Главное за квартал");
  });

  it("04: apply with the same arguments twice gives deeply equal results", () => {
    expect(run(createDeck(), exampleOps())).toEqual(run(createDeck(), exampleOps()));
  });

  it("04: apply does not change the input deck and returns a normalized deck", () => {
    const deck = exampleDeck();
    const before = structuredClone(deck);
    const result = value(run(deck, [{ op: "removeSlide", slide: "s1" }]));
    expect(deck).toEqual(before);
    expect(result.deck.slides).toHaveLength(1);
  });

  it("04: a batch with an error in the last operation does not change the deck", () => {
    const deck = exampleDeck();
    const before = structuredClone(deck);
    const result = run(deck, [
      { op: "removeSlide", slide: "s1" },
      { op: "removeSlide", slide: "s99" },
    ]);
    expect(result).toEqual({
      ok: false,
      diagnostics: [expect.objectContaining({ code: "op/unknown-slide", path: "/1/slide" })],
    });
    expect(deck).toEqual(before);
  });

  it("04: created lists the slide and elements of each operation by index", () => {
    expect(value(run(createDeck(), exampleOps())).created).toEqual([
      { op: 0, slide: "s1", elements: ["e1", "e2", "e3"] },
      { op: 1, slide: "s2", elements: ["e4", "e5"] },
    ]);
  });
});

describe("01: identifiers", () => {
  it("01: an empty deck gets s1 and e1", () => {
    const deck = value(run(createDeck(), [{ op: "addSlide", layout: "blank" }])).deck;
    expect(deck.slides[0]!.id).toBe("s1");
    const next = value(
      run(deck, [
        {
          op: "addElement",
          slide: "s1",
          element: { type: "shape", geometry: "rect", x: 0, y: 0, w: 10, h: 10 },
        },
      ]),
    ).deck;
    expect(next.slides[0]!.elements[0]!.id).toBe("e1");
  });

  it("01: a new id is one more than the largest number in the deck and in the batch", () => {
    const deck = exampleDeck(); // s1, s2; e1–e5
    const result = value(
      run(deck, [
        { op: "removeSlide", slide: "s1" },
        { op: "addSlide", layout: "section", slots: { title: "Part" } },
        { op: "addSlide", layout: "blank" },
      ]),
    );
    expect(result.created).toEqual(
      [
        { op: 1, slide: "s3", elements: ["e6", "e7"] },
        { op: 2, slide: "s4", elements: [] },
      ].filter((c) => c.elements.length > 0 || c.slide !== undefined),
    );
  });

  it("01: replaceSlide never reuses a number of the deck before the batch (R4)", () => {
    const deck = exampleDeck();
    const result = value(
      run(deck, [
        { op: "removeSlide", slide: "s1" },
        {
          op: "replaceSlide",
          slide: "s2",
          layout: "title-content",
          slots: { title: "A", body: "B" },
        },
      ]),
    );
    expect(result.created).toEqual([{ op: 1, elements: ["e6", "e7"] }]);
    expect(result.deck.slides[0]!.id).toBe("s2");
    expect(result.deck.slides[0]!.notes).toBe("Начать с выручки.");
  });

  it("01: between batches a removed largest number may be issued again", () => {
    const deck = exampleDeck();
    const removed = value(run(deck, [{ op: "removeElement", element: "e5" }])).deck;
    const added = value(
      run(removed, [
        {
          op: "addElement",
          slide: "s2",
          element: { type: "shape", geometry: "rect", x: 0, y: 0, w: 1, h: 1 },
        },
      ]),
    );
    expect(added.created).toEqual([{ op: 0, elements: ["e5"] }]);
  });

  it("04: an operation cannot refer to a slide or element created in the same batch", () => {
    const result = run(exampleDeck(), [
      { op: "addSlide", layout: "blank" },
      { op: "removeSlide", slide: "s3" },
    ]);
    expect(errors(result)).toEqual(["op/unknown-slide /1/slide"]);
    const element = run(exampleDeck(), [
      {
        op: "addElement",
        slide: "s1",
        element: { type: "shape", geometry: "rect", x: 0, y: 0, w: 1, h: 1 },
      },
      { op: "removeElement", element: "e6" },
    ]);
    expect(errors(element)).toEqual(["op/unknown-element /1/element"]);
  });
});

describe("04: op/ codes", () => {
  it("04: op/invalid — an operation that does not match the schema, with the path inside the batch", () => {
    const result = run(exampleDeck(), [
      { op: "removeSlide", slide: "s1" },
      { op: "addSlide", layout: "title", slots: { title: "x" }, colour: 1 },
    ]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "op/invalid",
        path: "/1/colour",
        data: expect.objectContaining({ reason: "schema/unknown-field" }),
      }),
    ]);
    expect(errors(run(createDeck(), [{ op: "fly" }]))).toEqual(["op/invalid /0/op"]);
    expect(errors(run(createDeck(), "nope" as never))).toEqual(["op/invalid "]);
  });

  it("04: op/invalid — a list deeper than the eighth level", () => {
    let item: unknown = "leaf";
    for (let i = 0; i < 9; i++) item = { text: `l${i}`, children: [item] };
    const result = run(createDeck(), [
      { op: "addSlide", layout: "title-content", slots: { title: "T", body: [item] } },
    ]);
    expect(errors(result)).toEqual(["op/invalid /0/slots/body"]);
    let ok: unknown = "leaf";
    for (let i = 0; i < 8; i++) ok = { text: `l${i}`, children: [ok] };
    expect(
      run(createDeck(), [
        { op: "addSlide", layout: "title-content", slots: { title: "T", body: [ok] } },
      ]).ok,
    ).toBe(true);
  });

  it("04: op/too-many-ops — more than 1000 operations", () => {
    const ops = Array.from({ length: 1001 }, () => ({ op: "addSlide", layout: "blank" }));
    expect(errors(run(createDeck(), ops))).toEqual(["op/too-many-ops "]);
    expect(run(createDeck(), ops.slice(1)).ok).toBe(true);
  });

  it("04: op/unknown-slide", () => {
    expect(errors(run(createDeck(), [{ op: "moveSlide", slide: "s1", to: 0 }]))).toEqual([
      "op/unknown-slide /0/slide",
    ]);
  });

  it("04: op/unknown-element", () => {
    expect(errors(run(exampleDeck(), [{ op: "removeElement", element: "e99" }]))).toEqual([
      "op/unknown-element /0/element",
    ]);
  });

  it("04: op/unknown-layout", () => {
    expect(errors(run(createDeck(), [{ op: "addSlide", layout: "title-chart" }]))).toEqual([
      "op/unknown-layout /0/layout",
    ]);
  });

  it("04: op/unknown-slot", () => {
    const result = run(createDeck(), [
      { op: "addSlide", layout: "title", slots: { title: "T", footer: "x" } },
    ]);
    expect(errors(result)).toEqual(["op/unknown-slot /0/slots/footer"]);
  });

  it("04: op/unknown-asset", () => {
    const result = run(createDeck(), [
      {
        op: "addSlide",
        layout: "image-text",
        slots: { title: "T", image: { asset: "00000000000000000000000000000000" } },
      },
    ]);
    expect(errors(result)).toEqual(["op/unknown-asset /0/slots/image/asset"]);
  });

  it("04: op/slot-value-type", () => {
    const result = run(createDeck(), [
      { op: "addSlide", layout: "title", slots: { title: { asset: ASSET } } },
    ]);
    expect(errors(result)).toEqual(["op/slot-value-type /0/slots/title"]);
    expect(
      errors(run(imageDeck(), [{ op: "setSlot", slide: "s1", slot: "image", value: "text" }])),
    ).toEqual(["op/slot-value-type /0/value"]);
  });

  it("04: op/required-slot-missing", () => {
    expect(errors(run(createDeck(), [{ op: "addSlide", layout: "title" }]))).toEqual([
      "op/required-slot-missing /0/slots/title",
    ]);
    expect(
      errors(run(exampleDeck(), [{ op: "setSlot", slide: "s2", slot: "body", value: null }])),
    ).toEqual(["op/required-slot-missing /0/value"]);
  });

  it("04: op/slot-not-found", () => {
    const result = run(
      exampleDeck(),
      [{ op: "setSlot", slide: "s2", slot: "footer", value: "x" }],
      {},
    );
    expect(errors(result)).toEqual(["op/slot-not-found /0/slot"]);
  });

  it("04: op/template-required", () => {
    expect(errors(run(createDeck(), [{ op: "addSlide", layout: "blank" }], {}))).toEqual([
      "op/template-required /0",
    ]);
    const image = run(
      imageDeck(),
      [{ op: "setSlot", slide: "s1", slot: "image", value: { asset: ASSET } }],
      {},
    );
    expect(errors(image)).toEqual(["op/template-required /0"]);
  });

  it("04: op/template-mismatch — name and size", () => {
    const other = { ...structuredClone(defaultTemplate), name: "corporate" };
    expect(
      errors(run(exampleDeck(), [{ op: "addSlide", layout: "blank" }], { template: other })),
    ).toEqual(["op/template-mismatch /0"]);
    const wide = { ...structuredClone(defaultTemplate), size: { w: 1280, h: 720 } };
    expect(
      errors(run(createDeck(), [{ op: "addSlide", layout: "blank" }], { template: wide })),
    ).toEqual(["op/template-mismatch /0"]);
  });

  it("04: op/index-out-of-range — addSlide.at, addElement.at, moveSlide.to", () => {
    const deck = exampleDeck();
    expect(errors(run(deck, [{ op: "addSlide", layout: "blank", at: 3 }]))).toEqual([
      "op/index-out-of-range /0/at",
    ]);
    expect(run(deck, [{ op: "addSlide", layout: "blank", at: 2 }]).ok).toBe(true);
    expect(errors(run(deck, [{ op: "moveSlide", slide: "s1", to: 2 }]))).toEqual([
      "op/index-out-of-range /0/to",
    ]);
    const element = { type: "shape", geometry: "rect", x: 0, y: 0, w: 1, h: 1 };
    expect(errors(run(deck, [{ op: "addElement", slide: "s2", element, at: 3 }]))).toEqual([
      "op/index-out-of-range /0/at",
    ]);
    const added = value(run(deck, [{ op: "addElement", slide: "s2", element, at: 0 }]));
    expect(added.deck.slides[1]!.elements[0]!.id).toBe("e6");
  });

  it("04: op/immutable-field", () => {
    const result = run(exampleDeck(), [
      { op: "updateElement", element: "e1", set: { type: "image" } },
    ]);
    expect(errors(result)).toEqual(["op/immutable-field /0/set/type"]);
    expect(
      errors(run(exampleDeck(), [{ op: "updateElement", element: "e1", set: { id: "e9" } }])),
    ).toEqual(["op/immutable-field /0/set/id"]);
  });

  it("04: op/slot-unfilled — an optional slot left empty is an info", () => {
    const result = run(createDeck(), [{ op: "addSlide", layout: "title", slots: { title: "T" } }]);
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "op/slot-unfilled",
        severity: "info",
        path: "/0/slots/subtitle",
      }),
    ]);
  });

  it("F14: op/slot-overflow is reported only by table slots (stage 6), a known gap of 10", () => {
    // Release 0.1 has no table slot kind; the code exists in the registry and is used by
    // the table slot kind of stage 6. Until then no test can trigger it, so the 10
    // criterion "every code is triggered by a test" has this one known exception
    // (CONTRACTS.md, semantic "Known gaps"). This test fails once a table slot exists,
    // to force a real op/slot-overflow test.
    expect(
      defaultTemplate.layouts.some((l) => l.slots.some((s) => (s.kind as string) === "table")),
    ).toBe(false);
  });
});

describe("04: slide operations", () => {
  it("04: addSlide copies the resolved background and decor without slot labels, then slots with slot and role labels", () => {
    const slide = exampleDeck().slides[0]!;
    expect(slide.background).toEqual({ color: "#FFFFFF" });
    expect(slide.elements[0]).toEqual({
      id: "e1",
      type: "shape",
      geometry: "rect",
      x: 0,
      y: 0,
      w: 16,
      h: 540,
      fill: { color: "#2563EB" },
    });
    expect(slide.elements.slice(1).map((e) => [e.slot, (e as ShapeElement).role])).toEqual([
      ["title", "title"],
      ["subtitle", undefined],
    ]);
  });

  it("04: text slots take valign, inset, paragraph and run style from the slot; links get linkColor and underline", () => {
    const body = shape(exampleDeck(), 1, 1);
    expect(body.text!.paragraphs[0]).toEqual({
      list: "bullet",
      lineSpacing: 1.15,
      spaceAfter: 6,
      runs: [
        { text: "Выручка выросла на ", font: "Arial", size: 20, color: "#1F2933" },
        { text: "18%", font: "Arial", size: 20, color: "#1F2933", bold: true },
      ],
    });
    expect(body.text!.paragraphs[1]!.level).toBeUndefined();
    expect(body.text!.paragraphs[2]!.level).toBe(1);
    expect(body.text!.paragraphs[3]!.runs[1]).toEqual({
      text: "в отчёте",
      font: "Arial",
      size: 20,
      color: "#1D4ED8",
      underline: true,
      link: { url: "https://example.com/report" },
    });
    expect(shape(exampleDeck(), 1, 0).text!.valign).toBe("middle");
  });

  it("04: a string value is paragraphs split at \\n; a list item keeps \\n as a line break", () => {
    const deck = value(
      run(createDeck(), [
        {
          op: "addSlide",
          layout: "two-columns",
          slots: { title: "T", left: "a\nb", right: ["c\nd"] },
        },
      ]),
    ).deck;
    expect(shape(deck, 0, 1).text!.paragraphs.map((p) => p.runs[0]!.text)).toEqual(["a", "b"]);
    expect(shape(deck, 0, 2).text!.paragraphs.map((p) => p.runs[0]!.text)).toEqual(["c\nd"]);
  });

  it("04: moveSlide, removeSlide and updateSlide", () => {
    const deck = exampleDeck();
    const moved = value(run(deck, [{ op: "moveSlide", slide: "s2", to: 0 }])).deck;
    expect(moved.slides.map((s) => s.id)).toEqual(["s2", "s1"]);
    const updated = value(
      run(deck, [
        { op: "updateSlide", slide: "s1", set: { background: { color: "#F5F7FA" }, notes: "Hi" } },
        { op: "updateSlide", slide: "s2", set: { notes: null } },
      ]),
    ).deck;
    expect(updated.slides[0]!.background).toEqual({ color: "#F5F7FA" });
    expect(updated.slides[0]!.notes).toBe("Hi");
    expect(updated.slides[1]!.notes).toBeUndefined();
  });

  it("04: updateSlide with a picture background takes the metadata from the context", () => {
    const result = value(run(createDeck(), [{ op: "addSlide", layout: "blank" }])).deck;
    const updated = value(
      run(result, [{ op: "updateSlide", slide: "s1", set: { background: { image: ASSET } } }]),
    );
    expect(updated.deck.assets).toEqual({ [ASSET]: assets[ASSET] });
    expect(
      errors(
        run(
          result,
          [{ op: "updateSlide", slide: "s1", set: { background: { image: PORTRAIT } } }],
          {},
        ),
      ),
    ).toEqual(["op/unknown-asset /0/set/background/image"]);
  });

  it("04: removing a slide that another slide links to rejects the batch", () => {
    const deck = exampleDeck();
    const linked = value(
      run(deck, [
        {
          op: "updateElement",
          element: "e2",
          set: {
            text: {
              paragraphs: [
                {
                  runs: [
                    {
                      text: "go",
                      font: "Arial",
                      size: 20,
                      color: "#000000",
                      link: { slide: "s2" },
                    },
                  ],
                },
              ],
            },
          },
        },
      ]),
    ).deck;
    const result = run(linked, [{ op: "removeSlide", slide: "s2" }]);
    expect(errors(result)).toEqual([
      "schema/dangling-link /slides/0/elements/1/text/paragraphs/0/runs/0/link/slide",
    ]);
  });
});

describe("04: setSlot", () => {
  it("04: setSlot for text keeps x, y, w, h and the color changed by a canonical operation", () => {
    const deck = exampleDeck();
    const recolored = value(
      run(deck, [
        { op: "updateElement", element: "e4", set: { x: 60, w: 800 } },
        {
          op: "updateElement",
          element: "e5",
          set: {
            text: {
              ...shape(deck, 1, 1).text,
              paragraphs: shape(deck, 1, 1).text!.paragraphs.map((p) => ({
                ...p,
                runs: p.runs.map((r) => ({ ...r, color: "#EF4444" })),
              })),
            },
          },
        },
      ]),
    ).deck;
    const result = value(
      run(recolored, [
        { op: "setSlot", slide: "s2", slot: "title", value: "New title" },
        { op: "setSlot", slide: "s2", slot: "body", value: ["One", "Two **bold**"] },
      ]),
    );
    expect(result.created).toEqual([]);
    const title = shape(result.deck, 1, 0);
    expect([title.id, title.x, title.y, title.w, title.h]).toEqual(["e4", 60, 40, 800, 64]);
    expect(title.text!.paragraphs[0]!.runs).toEqual([
      { text: "New title", font: "Arial", size: 30, color: "#1F2933", bold: true },
    ]);
    const body = shape(result.deck, 1, 1);
    expect(body.text!.paragraphs.flatMap((p) => p.runs.map((r) => r.color))).toEqual([
      "#EF4444",
      "#EF4444",
      "#EF4444",
    ]);
    expect(body.text!.paragraphs[1]!.runs[1]).toMatchObject({ text: "bold", bold: true });
    expect(body.text!.paragraphs[1]!.runs[0]!.bold).toBeUndefined();
  });

  it("04: setSlot without a template keeps the font size of the element and does not fit", () => {
    const deck = exampleDeck();
    const result = run(
      deck,
      [{ op: "setSlot", slide: "s2", slot: "title", value: "x ".repeat(80) }],
      {},
    );
    expect(codes(result.diagnostics)).toEqual(["text/overflow /0/value"]);
    expect(shape(value(result).deck, 1, 0).text!.paragraphs[0]!.runs[0]!.size).toBe(30);
    const fitted = run(deck, [
      { op: "setSlot", slide: "s2", slot: "title", value: "x ".repeat(80) },
    ]);
    expect(fitted.diagnostics.map((d) => d.code)).toContain("text/shrunk");
  });

  it("04: setSlot for a picture with other proportions recomputes the geometry from the slot frame", () => {
    const deck = imageDeck();
    const before = deck.slides[0]!.elements[1] as ImageElement;
    expect([before.x, before.y, before.w, before.h]).toEqual([48, 124, 420, 368]);
    const moved = value(
      run(deck, [{ op: "updateElement", element: "e2", set: { x: 10, opacity: 0.5 } }]),
    ).deck;
    const result = value(
      run(moved, [
        { op: "setSlot", slide: "s1", slot: "image", value: { asset: PORTRAIT, alt: "Portrait" } },
      ]),
    );
    const image = result.deck.slides[0]!.elements[1] as ImageElement;
    // 600×900 (ratio 0.667) in a 420×368 frame (ratio 1.141): cover crops top and bottom.
    expect(image).toMatchObject({
      id: "e2",
      x: 48,
      y: 124,
      w: 420,
      h: 368,
      asset: PORTRAIT,
      opacity: 0.5,
    });
    expect(image.crop!.l).toBe(0);
    expect(image.crop!.t).toBeCloseTo((1 - 600 / 900 / (420 / 368)) / 2, 4);
    expect(result.deck.assets).toEqual({ [PORTRAIT]: assets[PORTRAIT] });
  });

  it("04: an image slot without alt gives image/alt-missing; orientation is compensated", () => {
    const result = run(createDeck(), [
      { op: "addSlide", layout: "image-text", slots: { title: "T", image: { asset: ROTATED } } },
    ]);
    expect(codes(result.diagnostics)).toEqual([
      "image/alt-missing /0/slots/image",
      "op/slot-unfilled /0/slots/body",
    ]);
    const image = value(result).deck.slides[0]!.elements[1] as ImageElement;
    expect(image.rotation).toBe(90);
    // The element rectangle is the frame turned by 90 degrees around its center.
    expect([image.x, image.y, image.w, image.h]).toEqual([
      48 + (420 - 368) / 2,
      124 + (368 - 420) / 2,
      368,
      420,
    ]);
  });

  it("04: setSlot null removes the element; a missing element is recreated from the template", () => {
    const deck = exampleDeck();
    const removed = value(
      run(deck, [{ op: "setSlot", slide: "s1", slot: "subtitle", value: null }]),
    ).deck;
    expect(removed.slides[0]!.elements.map((e) => e.slot)).toEqual([undefined, "title"]);
    const recreated = value(
      run(removed, [{ op: "setSlot", slide: "s1", slot: "subtitle", value: "Back" }]),
    );
    expect(recreated.created).toEqual([{ op: 0, elements: ["e6"] }]);
    expect(recreated.deck.slides[0]!.elements.map((e) => e.slot)).toEqual([
      undefined,
      "title",
      "subtitle",
    ]);
  });

  it("04: setSlot for a picture on a slide without a known layout is op/unknown-layout or op/unknown-slot", () => {
    const deck = imageDeck();
    delete deck.slides[0]!.layout;
    expect(
      errors(run(deck, [{ op: "setSlot", slide: "s1", slot: "image", value: { asset: ASSET } }])),
    ).toEqual(["op/unknown-layout /0"]);
    const labelled = imageDeck();
    labelled.slides[0]!.layout = "title-content";
    labelled.slides[0]!.elements[1]!.slot = "picture";
    expect(
      errors(
        run(labelled, [{ op: "setSlot", slide: "s1", slot: "picture", value: { asset: ASSET } }]),
      ),
    ).toEqual(["op/unknown-slot /0"]);
  });
});

describe("04: element operations", () => {
  const rect = { type: "shape", geometry: "rect", x: 10, y: 10, w: 100, h: 50 };

  it("04: canonical operations need no template and do not touch provenance labels", () => {
    const deck = value(run(createDeck(), [{ op: "addSlide", layout: "blank" }])).deck;
    const result = value(
      run(deck, [{ op: "addElement", slide: "s1", element: { ...rect, slot: "mine" } }], {}),
    );
    expect(result.deck.slides[0]!.elements[0]).toEqual({ id: "e1", ...rect, slot: "mine" });
  });

  it("04: addElement reports schema problems as op/invalid inside the element", () => {
    const deck = exampleDeck();
    const result = run(deck, [{ op: "addElement", slide: "s1", element: { ...rect, w: "wide" } }]);
    expect(errors(result)).toEqual(["op/invalid /0/element/w"]);
  });

  it("04: updateElement replaces top-level fields and null removes an optional one", () => {
    const deck = value(
      run(exampleDeck(), [
        { op: "addElement", slide: "s1", element: { ...rect, fill: { color: "#000000" } } },
      ]),
    ).deck;
    const result = value(
      run(deck, [
        {
          op: "updateElement",
          element: "e6",
          set: { fill: null, stroke: { color: "#FF0000", width: 2 } },
        },
      ]),
    ).deck;
    expect(result.slides[0]!.elements[3]).toEqual({
      id: "e6",
      ...rect,
      stroke: { color: "#FF0000", width: 2 },
    });
  });

  it("04: updateElement rejects a field of another element type and invalid values with paths", () => {
    expect(
      errors(run(exampleDeck(), [{ op: "updateElement", element: "e1", set: { asset: ASSET } }])),
    ).toEqual(["op/invalid /0/set/asset"]);
    expect(
      errors(run(exampleDeck(), [{ op: "updateElement", element: "e1", set: { x: null } }])),
    ).toEqual(["op/invalid /0/set/x"]);
    expect(
      errors(run(exampleDeck(), [{ op: "updateElement", element: "e1", set: { w: -5 } }])),
    ).toEqual(["op/invalid /0/set/w"]);
  });

  it("04: updateElement with a pointer changes one place and keeps the rest of the field", () => {
    const deck = exampleDeck();
    const before = title(deck);
    const result = value(
      run(deck, [
        {
          op: "updateElement",
          element: before.id,
          set: {
            "/text/paragraphs/0/runs/0/color": "#2563EB",
            "/text/paragraphs/0/runs/0/text": "New title",
            "/text/paragraphs/0/runs/0/italic": true,
          },
        },
      ]),
    ).deck;
    const expected = structuredClone(before);
    Object.assign(expected.text!.paragraphs[0]!.runs[0]!, {
      color: "#2563EB",
      text: "New title",
      italic: true,
    });
    expect(title(result)).toEqual(expected);
    expect(title(deck)).toEqual(before);
  });

  it("04: a pointer null removes an optional field and is a no-op for an absent one", () => {
    const deck = exampleDeck();
    const before = title(deck);
    const result = value(
      run(deck, [
        {
          op: "updateElement",
          element: before.id,
          set: { "/text/valign": null, "/text/paragraphs/0/runs/0/strike": null },
        },
      ]),
    ).deck;
    const { valign: _valign, ...text } = before.text!;
    expect(title(result)).toEqual({ ...before, text });
    expect(
      errors(
        run(deck, [
          {
            op: "updateElement",
            element: before.id,
            set: { "/text/paragraphs/0/runs/0/font": null },
          },
        ]),
      ),
    ).toEqual(["op/invalid /0/set/~1text~1paragraphs~10~1runs~10~1font"]);
  });

  it("04: a pointer through a missing place is op/path-not-found", () => {
    const deck = exampleDeck();
    const id = title(deck).id;
    const fail = (key: string) =>
      errors(run(deck, [{ op: "updateElement", element: id, set: { [key]: "#2563EB" } }]));
    expect(fail("/text/paragraphs/9/runs/0/color")).toEqual([
      "op/path-not-found /0/set/~1text~1paragraphs~19~1runs~10~1color",
    ]);
    expect(fail("/text/paragraphs/00/runs/0/color")).toEqual([
      "op/path-not-found /0/set/~1text~1paragraphs~100~1runs~10~1color",
    ]);
    expect(fail("/text/paragraphs/0/runs/1")).toEqual([
      "op/path-not-found /0/set/~1text~1paragraphs~10~1runs~11",
    ]);
    expect(fail("/text/paragraphs/0/runs/0/color/x")).toEqual([
      "op/path-not-found /0/set/~1text~1paragraphs~10~1runs~10~1color~1x",
    ]);
    expect(fail("/fill/color")).toEqual(["op/path-not-found /0/set/~1fill~1color"]);
  });

  it("04: a malformed, appending, prototype or overlapping pointer is op/invalid-path", () => {
    const deck = exampleDeck();
    const id = title(deck).id;
    const fail = (set: Record<string, unknown>) =>
      errors(run(deck, [{ op: "updateElement", element: id, set }]));
    expect(fail({ "/text/paragraphs/-": {} })).toEqual([
      "op/invalid-path /0/set/~1text~1paragraphs~1-",
    ]);
    expect(fail({ "/text/~2": 1 })).toEqual(["op/invalid-path /0/set/~1text~1~02"]);
    expect(fail({ "/text/__proto__/x": 1 })).toEqual([
      "op/invalid-path /0/set/~1text~1__proto__~1x",
    ]);
    expect(fail({ text: null, "/text/valign": "top" })).toEqual([
      "op/invalid-path /0/set/~1text~1valign",
    ]);
    expect(fail({ "/text/valign": "top", "/text": null })).toEqual([
      "op/invalid-path /0/set/~1text",
    ]);
    expect(fail({ x: 1, "/x": 2 })).toEqual(["op/invalid-path /0/set/~1x"]);
  });

  it("04: a pointer field is checked like a top-level key", () => {
    const deck = exampleDeck();
    const id = title(deck).id;
    const fail = (set: Record<string, unknown>) =>
      errors(run(deck, [{ op: "updateElement", element: id, set }]));
    expect(fail({ "/id": "e9" })).toEqual(["op/immutable-field /0/set/~1id"]);
    expect(fail({ "/asset/x": ASSET })).toEqual(["op/invalid /0/set/~1asset~1x"]);
    expect(fail({ "/": 1 })).toEqual(["op/invalid /0/set/~1"]);
    expect(fail({ colour: "x", w: "wide" })).toEqual([
      "op/invalid /0/set/colour",
      "op/invalid /0/set/w",
    ]);
  });

  it("04: schema problems inside a pointer value are reported inside its key", () => {
    const deck = exampleDeck();
    const id = title(deck).id;
    expect(
      errors(
        run(deck, [
          {
            op: "updateElement",
            element: id,
            set: { "/text/paragraphs/0": { runs: [{ text: "x", size: 12, color: "#000000" }] } },
          },
        ]),
      ),
    ).toEqual(["op/invalid /0/set/~1text~1paragraphs~10/runs/0/font"]);
    expect(
      errors(
        run(deck, [
          { op: "updateElement", element: id, set: { "/text/paragraphs/0/runs/0/color": "blue" } },
        ]),
      ),
    ).toEqual(["op/invalid /0/set/~1text~1paragraphs~10~1runs~10~1color"]);
  });

  it("04: a pointer that adds text may give text/overflow", () => {
    const deck = exampleDeck();
    const id = title(deck).id;
    const result = run(deck, [
      {
        op: "updateElement",
        element: id,
        set: { "/text/paragraphs/0/runs/0/text": "x ".repeat(200) },
      },
    ]);
    expect(codes(result.diagnostics)).toEqual(["text/overflow /0/set"]);
  });

  it("04: updateElement reports text that did not fit before only when its ratio grew", () => {
    const words = (n: number) => "word ".repeat(n).trim();
    const body = (text: string) => ({
      paragraphs: [{ runs: [{ text, font: "Arial", size: 12, color: "#000000" }] }],
    });
    const blank = value(run(createDeck(), [{ op: "addSlide", layout: "blank" }])).deck;
    const added = run(blank, [
      { op: "addElement", slide: "s1", element: { ...rect, text: body(words(40)) } },
    ]);
    const before = added.diagnostics.find((d) => d.code === "text/overflow")!.data!.ratio;
    expect(before).toBeGreaterThan(1.5);
    const deck = value(added).deck;
    const id = deck.slides[0]!.elements[0]!.id;
    const text = (n: number) => [
      { op: "updateElement", element: id, set: { "/text/paragraphs/0/runs/0/text": words(n) } },
    ];
    expect(run(deck, text(30)).diagnostics).toEqual([]);
    expect(run(deck, [{ op: "updateElement", element: id, set: { x: 20 } }]).diagnostics).toEqual(
      [],
    );
    const worse = run(deck, text(80)).diagnostics;
    expect(codes(worse)).toEqual(["text/overflow /0/set"]);
    expect(worse[0]!.data).toEqual({ ratio: expect.any(Number), before });
    expect(worse[0]!.data!.ratio).toBeGreaterThan(before as number);
    const whole = run(deck, [{ op: "updateElement", element: id, set: { text: body(words(80)) } }]);
    expect(codes(whole.diagnostics)).toEqual(["text/overflow /0/set"]);
  });

  it("04: a canonical operation that adds text may give text/overflow but never changes the size", () => {
    const deck = exampleDeck();
    const result = run(deck, [
      {
        op: "addElement",
        slide: "s1",
        element: {
          ...rect,
          text: {
            paragraphs: [
              { runs: [{ text: "x ".repeat(100), font: "Arial", size: 40, color: "#000000" }] },
            ],
          },
        },
      },
    ]);
    expect(codes(result.diagnostics)).toEqual(["text/overflow /0/element"]);
    expect(shape(value(result).deck, 0, 3).text!.paragraphs[0]!.runs[0]!.size).toBe(40);
  });

  it("04: a canonical picture with EXIF orientation and no rotation gives image/orientation-uncompensated", () => {
    const deck = exampleDeck();
    const element = { type: "image", asset: ROTATED, x: 0, y: 0, w: 80, h: 60 };
    const result = run(deck, [{ op: "addElement", slide: "s1", element }]);
    expect(codes(result.diagnostics)).toEqual(["image/orientation-uncompensated /0/element"]);
    expect(value(result).deck.assets).toEqual({ [ROTATED]: assets[ROTATED] });
    const compensated = run(deck, [
      { op: "addElement", slide: "s1", element: { ...element, rotation: 90 } },
    ]);
    expect(compensated.diagnostics).toEqual([]);
    expect(errors(run(deck, [{ op: "addElement", slide: "s1", element }], {}))).toEqual([
      "op/unknown-asset /0/element/asset",
    ]);
  });

  it("04: removeElement removes the element", () => {
    const deck = value(run(exampleDeck(), [{ op: "removeElement", element: "e1" }])).deck;
    expect(deck.slides[0]!.elements.map((e) => e.id)).toEqual(["e2", "e3"]);
  });
});

describe("04: apply — inputs", () => {
  it("04: an invalid input deck is rejected with deck paths", () => {
    const deck = createDeck();
    Object.assign(deck, { extra: 1 });
    expect(errors(run(deck, []))).toEqual(["schema/unknown-field /extra"]);
  });

  it("04: an invalid template in the context is rejected", () => {
    const template = { ...structuredClone(defaultTemplate), name: "has space" };
    expect(errors(run(createDeck(), [], { template }))).toEqual(["schema/invalid-value /name"]);
  });

  it("04: invalid asset metadata in the context is rejected", () => {
    const result = run(createDeck(), [], { assets: { [ASSET]: { type: "image/bmp" } } as never });
    expect(errors(result)[0]).toMatch(/^schema\/\S+ \/assets\//);
  });

  it("04: apply never throws on arbitrary JSON operations", () => {
    const deck = exampleDeck();
    const opNames = fc.constantFrom(
      "addSlide",
      "replaceSlide",
      "removeSlide",
      "moveSlide",
      "setSlot",
      "updateSlide",
      "addElement",
      "updateElement",
      "removeElement",
    );
    const op = fc.record(
      {
        op: opNames,
        slide: fc.constantFrom("s1", "s2", "s9"),
        element: fc.oneof(fc.constantFrom("e1", "e2", "e9"), fc.jsonValue()),
        layout: fc.constantFrom("title", "image-text", "nope"),
        slot: fc.constantFrom("title", "body", "image", "x"),
        value: fc.oneof(fc.jsonValue(), fc.constant({ asset: ASSET })),
        slots: fc.dictionary(fc.constantFrom("title", "body", "image"), fc.jsonValue()),
        set: fc.dictionary(fc.constantFrom("x", "text", "fill", "notes", "id"), fc.jsonValue()),
        at: fc.integer({ min: -1, max: 5 }),
        to: fc.integer({ min: -1, max: 5 }),
      },
      { requiredKeys: ["op"] },
    );
    fc.assert(
      fc.property(fc.array(fc.oneof(op, fc.jsonValue()), { maxLength: 4 }), (ops) => {
        const result = run(deck, ops);
        expect(result.ok === result.diagnostics.every((d) => d.severity !== "error")).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("04: apply never throws on random operations", () => {
    const inputs: unknown[] = [
      null,
      1,
      "x",
      {},
      { op: "addSlide" },
      { op: "setSlot", slide: "s1", slot: 1 },
      [],
    ];
    for (const op of inputs) {
      expect(() => run(exampleDeck(), [op])).not.toThrow();
      expect(run(exampleDeck(), [op]).ok).toBe(false);
    }
  });
});
