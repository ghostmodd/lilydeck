import { describe, expect, it } from "vitest";
import { placeInSlot } from "./image_placement.ts";

const slot = { x: 100, y: 50, w: 400, h: 200 }; // ratio 2
const meta = (width: number, height: number, orientation?: 2 | 3 | 4 | 5 | 6 | 7 | 8) =>
  orientation === undefined ? { width, height } : { width, height, orientation };
const NO_CROP = { l: 0, t: 0, r: 0, b: 0 };

describe("image: placement in a slot", () => {
  it("image: contain, picture wider than the slot: full width, centered vertically", () => {
    expect(placeInSlot(slot, "contain", meta(400, 100))).toEqual({
      x: 100,
      y: 100,
      w: 400,
      h: 100,
      rotation: 0,
      flipH: false,
      crop: NO_CROP,
    });
  });

  it("image: contain, picture narrower than the slot: full height, centered horizontally", () => {
    expect(placeInSlot(slot, "contain", meta(100, 100))).toMatchObject({
      x: 200,
      y: 50,
      w: 200,
      h: 200,
      crop: NO_CROP,
    });
  });

  it("image: contain and cover, equal proportions: the slot frame without crop", () => {
    for (const mode of ["contain", "cover"] as const) {
      expect(placeInSlot(slot, mode, meta(800, 400))).toMatchObject({ ...slot, crop: NO_CROP });
    }
  });

  it("image: cover, picture wider than the slot: the slot frame, left and right cropped", () => {
    const placed = placeInSlot(slot, "cover", meta(400, 100)); // ratio 4: keep half the width
    expect(placed).toMatchObject(slot);
    expect(placed.crop).toEqual({ l: 0.25, t: 0, r: 0.25, b: 0 });
  });

  it("image: cover, picture narrower than the slot: top and bottom cropped", () => {
    const placed = placeInSlot(slot, "cover", meta(100, 100)); // ratio 1: keep half the height
    expect(placed.crop).toEqual({ l: 0, t: 0.25, r: 0, b: 0.25 });
  });

  it("image: orientation 6 swaps sides, rotates by 90 and maps the screen crop", () => {
    // Stored 100×400, shown 400×100 (ratio 4) in a ratio-2 slot: screen crop L = R = 0.25.
    const placed = placeInSlot(slot, "cover", meta(100, 400, 6));
    expect(placed).toEqual({
      x: 100 + (400 - 200) / 2,
      y: 50 + (200 - 400) / 2,
      w: 200,
      h: 400,
      rotation: 90,
      flipH: false,
      crop: { l: 0, t: 0.25, r: 0, b: 0.25 },
    });
  });

  it("image: the orientation table gives rotation, flip and crop for all eight values", () => {
    const screen = placeInSlot(slot, "cover", meta(400, 100)).crop; // L = R = 0.25
    const rows: [number, number, boolean, { l: number; t: number; r: number; b: number }][] = [
      [2, 0, true, { l: screen.r, t: screen.t, r: screen.l, b: screen.b }],
      [3, 180, false, { l: screen.r, t: screen.b, r: screen.l, b: screen.t }],
      [4, 180, true, { l: screen.l, t: screen.b, r: screen.r, b: screen.t }],
    ];
    for (const [orientation, rotation, flipH, crop] of rows) {
      expect(placeInSlot(slot, "cover", meta(400, 100, orientation as 2))).toMatchObject({
        rotation,
        flipH,
        crop,
      });
    }
    // Swapped orientations: shown 400×100 means stored 100×400; screen crop L = R = 0.25.
    const swapped: [number, number, boolean, { l: number; t: number; r: number; b: number }][] = [
      [5, 270, true, { l: 0, t: 0.25, r: 0, b: 0.25 }],
      [6, 90, false, { l: 0, t: 0.25, r: 0, b: 0.25 }],
      [7, 90, true, { l: 0, t: 0.25, r: 0, b: 0.25 }],
      [8, 270, false, { l: 0, t: 0.25, r: 0, b: 0.25 }],
    ];
    for (const [orientation, rotation, flipH, crop] of swapped) {
      expect(placeInSlot(slot, "cover", meta(100, 400, orientation as 5))).toMatchObject({
        w: 200,
        h: 400,
        rotation,
        flipH,
        crop,
      });
    }
  });
});
