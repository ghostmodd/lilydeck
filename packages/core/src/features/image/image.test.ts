import { describe, expect, it } from "vitest";
import { normalize } from "../../normalize.ts";
import type { Deck } from "../../schema/deck.ts";
import { validate } from "../../validate.ts";
import reference from "./fixtures/image.deck.json" with { type: "json" };
import { imageOutliner } from "./outline.ts";
import type { ImageElement } from "./schema.ts";

const deck = () => structuredClone(reference) as Deck;
const image = (d: Deck, i: number) =>
  d.slides[0]!.elements[i] as ImageElement & Record<string, unknown>;
const codes = (d: Deck) => validate(d).diagnostics.map((x) => `${x.code} ${x.path ?? ""}`);
const AT = "/slides/0/elements/0";

describe("image: schema", () => {
  it("image: reference deck is valid and in normal form", () => {
    expect(validate(deck()).diagnostics).toEqual([]);
    expect(normalize(deck())).toEqual(deck());
  });

  it("image: w > 0 and h > 0", () => {
    const d = deck();
    image(d, 0).h = 0;
    expect(codes(d)).toEqual([`schema/geometry-constraint ${AT}/h`]);
  });

  it("image: asset must be in the manifest", () => {
    const d = deck();
    image(d, 0).asset = "0".repeat(32);
    expect(codes(d)).toEqual([`schema/unknown-asset ${AT}/asset`]);
  });

  it("image: each crop fraction is in [0, 1)", () => {
    const d = deck();
    image(d, 0).crop = { l: 1, t: -0.1, r: 0, b: 0 };
    expect(codes(d)).toEqual([
      `schema/invalid-value ${AT}/crop/l`,
      `schema/invalid-value ${AT}/crop/t`,
    ]);
  });

  it("image: l + r < 1 and t + b < 1", () => {
    const d = deck();
    image(d, 0).crop = { l: 0.5, t: 0.6, r: 0.5, b: 0.4 };
    expect(codes(d)).toEqual([
      `schema/invalid-value ${AT}/crop`,
      `schema/invalid-value ${AT}/crop`,
    ]);
  });

  it("image: alt is at most 2000 characters", () => {
    const d = deck();
    image(d, 0).alt = "a".repeat(2001);
    expect(codes(d)).toEqual([`schema/invalid-value ${AT}/alt`]);
    image(d, 0).alt = "a".repeat(2000);
    expect(codes(d)).toEqual([]);
  });

  it("image: proportions off by more than 2% warn with image/distorted", () => {
    const d = deck();
    // Visible part 912.96 × 800 → ratio 1.1412; 2% is about 0.0228.
    image(d, 0).w = 368 * 1.1412 * 1.03;
    image(d, 0).w = Math.round(image(d, 0).w * 100) / 100;
    const result = validate(d);
    expect(result.ok).toBe(true);
    expect(codes(d)).toEqual([`image/distorted ${AT}`]);
    image(d, 0).w = Math.round(368 * 1.1412 * 1.015 * 100) / 100;
    expect(codes(d)).toEqual([]);
  });

  it("image: orientation does not change the distortion rule (stored pixels)", () => {
    const d = deck();
    // e2 shows a 4032×3024 photo with orientation 6; w/h follows the stored pixels.
    image(d, 1).w = 180;
    image(d, 1).h = 240;
    expect(codes(d)).toEqual(["image/distorted /slides/0/elements/1"]);
  });
});

describe("image: outline", () => {
  it("image: outline gives asset and alt only", () => {
    expect(imageOutliner.outline(image(deck(), 0))).toEqual({
      id: "e1",
      type: "image",
      image: { asset: "3f2a9c0d5e6b7a8f1c2d3e4f5a6b7c8d", alt: "Team at the conference" },
    });
    expect(imageOutliner.outline(image(deck(), 1))).toEqual({
      id: "e2",
      type: "image",
      image: { asset: "9b1e2f3a4c5d6e7f8091a2b3c4d5e6f7" },
    });
  });
});
