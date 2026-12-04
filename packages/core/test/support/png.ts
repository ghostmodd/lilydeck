import { zlibSync } from "fflate";
import { concat, PNG_SIGNATURE, pngChunk } from "./images.ts";

/** RGB color of a pixel. */
export type Rgb = readonly [number, number, number];

/**
 * A minimal 8-bit RGB PNG (IHDR, one IDAT, IEND) that the asset gate keeps byte for
 * byte. Deterministic: the same arguments give the same bytes, hence the same asset id.
 */
export function makePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => Rgb,
): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  let at = 0;
  for (let y = 0; y < height; y++) {
    raw[at++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[at++] = r;
      raw[at++] = g;
      raw[at++] = b;
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8); // bit depth 8, RGB, deflate, no filter method, no interlace
  return concat(
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", zlibSync(raw, { level: 9 })),
    pngChunk("IEND", new Uint8Array()),
  );
}

/**
 * Pictures of the reference deck `features/image/fixtures/with_assets.deck.json`; the
 * `.png` files next to it were written from these generators and pass the gate unchanged.
 */
export const FIXTURE_PICTURES = {
  /** 160×100: red, green, blue, yellow quadrants and a white diagonal; shows crop and flips. */
  quadrants: () =>
    makePng(160, 100, (x, y) => {
      if (Math.abs(x / 160 - y / 100) < 0.02) return [255, 255, 255];
      if (x < 80) return y < 50 ? [220, 38, 38] : [37, 99, 235];
      return y < 50 ? [22, 163, 74] : [234, 179, 8];
    }),
  /** 192×108 pastel gradient for a background picture. */
  gradient: () =>
    makePng(192, 108, (x, y) => [
      Math.round(200 + (55 * x) / 191),
      Math.round(220 + (35 * y) / 107),
      245,
    ]),
} as const;
