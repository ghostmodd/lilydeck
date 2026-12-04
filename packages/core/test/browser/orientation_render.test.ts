/**
 * D8 / features/image.md, "Ориентация": the eight EXIF orientations, rendered in Chromium,
 * show the picture straight. A synthetic asymmetric picture D (the "straight" look) is turned
 * into the stored pixels S_o that EXIF orientation `o` would need, then placed with the
 * element fields the orientation table gives (rotation, flipH, swapped frame, mapped crop)
 * and an ASYMMETRIC crop. The render must match the render of D itself with orientation 1.
 * The forward pixel mappings below are written independently of ORIENTATIONS.
 */
import { page } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { renderSlide } from "../../src/render/index.ts";
import { ORIENTATIONS } from "../../src/semantic/slots/image_placement.ts";
import type { Deck } from "../../src/schema/deck.ts";

const DW = 160;
const DH = 100;
/** Screen box in pt and the asymmetric crop of the straight picture D. */
const BOX = { x: 20, y: 20, w: 200, h: 120 };
const CROP = { l: 0.1, t: 0.3, r: 0.25, b: 0.05 };

/** Where stored pixel (x, y) of a W×H picture lands in the displayed picture (EXIF table). */
const FORWARD: Record<number, (x: number, y: number, w: number, h: number) => [number, number]> = {
  1: (x, y) => [x, y],
  2: (x, y, w) => [w - 1 - x, y],
  3: (x, y, w, h) => [w - 1 - x, h - 1 - y],
  4: (x, y, _w, h) => [x, h - 1 - y],
  5: (x, y) => [y, x],
  6: (x, y, _w, h) => [h - 1 - y, x],
  7: (x, y, w, h) => [h - 1 - y, w - 1 - x],
  8: (x, y, w) => [y, w - 1 - x],
};

/** The straight picture: four colored quadrants and a white "F" in the upper left. */
function straightPicture(): ImageData {
  const data = new ImageData(DW, DH);
  const colors = [
    [0x3e, 0x7c, 0xb1],
    [0xf0, 0xb4, 0x29],
    [0x2f, 0x81, 0x32],
    [0xba, 0x25, 0x25],
  ];
  const u = 10;
  const inF = (x: number, y: number) =>
    (x >= u && x < 2 * u && y >= u && y < 7 * u) ||
    (x >= u && x < 4 * u && y >= u && y < 2 * u) ||
    (x >= u && x < 3 * u && y >= 4 * u && y < 5 * u);
  for (let y = 0; y < DH; y++) {
    for (let x = 0; x < DW; x++) {
      const [r, g, b] = inF(x, y)
        ? [255, 255, 255]
        : colors[(x < DW / 2 ? 0 : 1) + (y < DH / 2 ? 0 : 2)]!;
      data.data.set([r ?? 0, g ?? 0, b ?? 0, 255], (y * DW + x) * 4);
    }
  }
  return data;
}

/** The stored pixels for orientation `o`: displaying them with `o` gives `straight`. */
function storedPicture(straight: ImageData, o: number): { url: string; w: number; h: number } {
  const swap = ORIENTATIONS[o]!.swap;
  const w = swap ? DH : DW;
  const h = swap ? DW : DH;
  const stored = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [dx, dy] = FORWARD[o]!(x, y, w, h);
      const from = (dy * DW + dx) * 4;
      stored.data.set(straight.data.subarray(from, from + 4), (y * w + x) * 4);
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.putImageData(stored, 0, 0);
  return { url: canvas.toDataURL("image/png"), w, h };
}

/** The element for orientation `o`: frame, rotation, flip and crop from the table. */
function elementFor(o: number, asset: string, applyTable = true): Record<string, unknown> {
  const t = ORIENTATIONS[applyTable ? o : 1]!;
  const cx = BOX.x + BOX.w / 2;
  const cy = BOX.y + BOX.h / 2;
  const frame = t.swap ? { x: cx - BOX.h / 2, y: cy - BOX.w / 2, w: BOX.h, h: BOX.w } : { ...BOX };
  return {
    id: "e1",
    type: "image",
    ...frame,
    ...(t.rotation === 0 ? {} : { rotation: t.rotation }),
    ...(t.flipH ? { flipH: true } : {}),
    crop: t.crop(CROP),
    asset,
  };
}

let host: HTMLElement | undefined;
afterEach(() => host?.remove());

/** Renders one image element in a slide and returns the pixels of the slide area. */
async function pixels(
  element: Record<string, unknown>,
  url: string,
  stored: { w: number; h: number },
): Promise<ImageData> {
  const asset = "a".repeat(32);
  const deck = {
    version: "0.1",
    size: { w: 240, h: 160 },
    assets: { [asset]: { type: "image/png", bytes: 1, width: stored.w, height: stored.h } },
    slides: [{ id: "s1", background: { color: "#FFFFFF" }, elements: [{ ...element, asset }] }],
  } as unknown as Deck;
  host = document.createElement("div");
  host.style.cssText = "width:240pt;height:160pt;overflow:hidden;position:relative";
  host.innerHTML = renderSlide(deck, "s1", { assetUrl: () => url });
  document.body.append(host);
  await Promise.all([...host.querySelectorAll("img")].map((img) => img.decode()));
  const shot: string | { base64: string } = await page
    .elementLocator(host)
    .screenshot({ base64: true, save: false });
  const png = Uint8Array.from(atob(typeof shot === "string" ? shot : shot.base64), (c) =>
    c.charCodeAt(0),
  );
  const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const g = canvas.getContext("2d")!;
  g.drawImage(bitmap, 0, 0);
  host.remove();
  return g.getImageData(0, 0, canvas.width, canvas.height);
}

/** Fraction of pixels whose channels differ by more than 60. */
function mismatch(a: ImageData, b: ImageData): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let bad = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(
      Math.abs(a.data[i]! - b.data[i]!),
      Math.abs(a.data[i + 1]! - b.data[i + 1]!),
      Math.abs(a.data[i + 2]! - b.data[i + 2]!),
    );
    if (d > 60) bad++;
  }
  return bad / (a.data.length / 4);
}

describe("D8: the eight orientations render straight", () => {
  const straight = straightPicture();
  const ASSET = "a".repeat(32);

  it("D8: the crop is asymmetric in all four axis-swapping orientations", () => {
    for (const o of [5, 6, 7, 8]) {
      const mapped = ORIENTATIONS[o]!.crop(CROP);
      expect(new Set(Object.values(mapped)).size).toBe(4);
      expect(ORIENTATIONS[o]!.swap).toBe(true);
    }
  });

  for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`D8: orientation ${o} matches the straight render`, async () => {
      const reference = await pixelsOf(1);
      const actual = await pixelsOf(o);
      expect(mismatch(actual, reference)).toBeLessThan(0.02);
    });
  }

  it("D8: control, stored pixels shown without the orientation fields do not match", async () => {
    const reference = await pixelsOf(1);
    for (const o of [2, 3, 4, 5, 6, 7, 8]) {
      const wrong = storedPicture(straight, o);
      const element = elementFor(o, ASSET, false);
      expect(
        mismatch(await pixels(element, wrong.url, wrong), reference),
        `o=${o}`,
      ).toBeGreaterThan(0.1);
    }
  });

  async function pixelsOf(o: number): Promise<ImageData> {
    const stored = storedPicture(straight, o);
    return pixels(elementFor(o, ASSET), stored.url, stored);
  }
});
