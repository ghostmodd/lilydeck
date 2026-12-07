/**
 * Test data shared by the server tests.
 *
 * - `semanticExampleOps()`: the batch of 04-semantic.md, "Пример" (copied into
 *   `test/fixtures/spec` as is), without the chart slide: release 0.1 has no chart
 *   layout. A fresh copy on every call.
 * - `makePng(w, h, rgb)`: a minimal 8-bit RGB PNG the asset gate keeps byte for byte;
 *   `tinyPng()` is a 2×2 one. Deterministic: the same arguments give the same asset id.
 * - `toBase64(bytes)`: standard base64 with padding.
 */
import { deflateSync } from "node:zlib";
import semanticExample from "../fixtures/spec/04-semantic.example.json" with { type: "json" };

export function semanticExampleOps(): Record<string, unknown>[] {
  return structuredClone(semanticExample).filter(
    (op) => (op as { layout?: string }).layout !== "title-chart",
  ) as Record<string, unknown>[];
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function makePng(
  width: number,
  height: number,
  rgb: readonly [number, number, number] = [37, 99, 235],
): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw.set(rgb, y * (1 + width * 3) + 1 + x * 3);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export const tinyPng = (): Uint8Array => makePng(2, 2);

export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
