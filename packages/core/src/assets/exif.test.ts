// EXIF cleaning against crafted directory graphs (S-H2): the walk is linear in the block,
// and a block over the work cap is removed whole.
import { describe, expect, it } from "vitest";
import {
  ascii,
  concat,
  jpegSegment,
  pngChunk,
  tinyJpeg,
  tinyPng,
} from "../../test/support/images.ts";
import { cleanExif, MAX_EXIF_WORK } from "./exif.ts";
import { admitAsset } from "./gate.ts";

const TAG_GPS_IFD = 0x8825;
const TYPE_LONG = 4;
const TYPE_RATIONAL = 5;

/**
 * Little-endian TIFF: IFD0 holds `links` GPS links spread over `directories` GPS
 * directories of `entries` entries each; every entry points at one shared RATIONAL value.
 */
function gpsGraph(links: number, directories: number, entries: number) {
  const ifd0 = 8;
  const firstDirectory = ifd0 + 2 + links * 12 + 4;
  const directorySize = 2 + entries * 12 + 4;
  const value = firstDirectory + directories * directorySize;
  const tiff = new Uint8Array(value + 24).fill(0xaa, value);
  const view = new DataView(tiff.buffer);
  tiff.set(ascii("II"));
  view.setUint16(2, 42, true);
  view.setUint32(4, ifd0, true);
  view.setUint16(ifd0, links, true);
  for (let i = 0; i < links; i++) {
    const at = ifd0 + 2 + i * 12;
    view.setUint16(at, TAG_GPS_IFD, true);
    view.setUint16(at + 2, TYPE_LONG, true);
    view.setUint32(at + 4, 1, true);
    view.setUint32(at + 8, firstDirectory + (i % directories) * directorySize, true);
  }
  for (let d = 0; d < directories; d++) {
    const start = firstDirectory + d * directorySize;
    view.setUint16(start, entries, true);
    for (let j = 0; j < entries; j++) {
      const at = start + 2 + j * 12;
      view.setUint16(at, 2, true);
      view.setUint16(at + 2, TYPE_RATIONAL, true);
      view.setUint32(at + 4, 3, true);
      view.setUint32(at + 8, value, true);
    }
  }
  return { tiff, firstDirectory };
}

const pngWithExif = (tiff: Uint8Array) => tinyPng([pngChunk("eXIf", tiff)]);
const jpegWithExif = (tiff: Uint8Array) =>
  tinyJpeg([jpegSegment(0xe1, concat(ascii("Exif\0\0"), tiff))]);

describe("S-H2: EXIF cleaning stays linear on crafted directory graphs", () => {
  it("S-H2: a GPS directory linked many times is walked once and cleaned", () => {
    // Walked per link, 1000 links × 1001 would be far over the work cap.
    const { tiff, firstDirectory } = gpsGraph(1000, 1, 1000);
    const cleaned = cleanExif(tiff);
    expect(cleaned?.removed).toEqual(["exif-gps"]);
    expect(cleaned!.tiff.length).toBe(tiff.length);
    expect(cleaned!.tiff.subarray(firstDirectory).every((b) => b === 0)).toBe(true);
    expect(new DataView(cleaned!.tiff.buffer).getUint16(8, true)).toBe(0);
  });

  it("S-H2: a walk within MAX_EXIF_WORK is cleaned, one over it removes the block", () => {
    // A directory costs one plus its entries.
    expect(cleanExif(gpsGraph(1, 1, MAX_EXIF_WORK - 1).tiff)?.removed).toEqual(["exif-gps"]);
    expect(cleanExif(gpsGraph(1, 1, MAX_EXIF_WORK).tiff)).toBeUndefined();
  });

  it("S-H2: many distinct GPS directories together go over the cap", () => {
    expect(cleanExif(gpsGraph(100, 100, 50).tiff)).toBeUndefined();
  });

  it("S-H2: past the cap the gate drops the whole EXIF block as `exif` (png and jpeg)", async () => {
    const { tiff } = gpsGraph(1, 1, MAX_EXIF_WORK); // fits one JPEG segment
    for (const file of [pngWithExif(tiff), jpegWithExif(tiff)]) {
      const admitted = await admitAsset(file);
      expect(admitted.ok).toBe(true);
      if (!admitted.ok) continue;
      expect(admitted.diagnostics.find((d) => d.code === "asset/metadata-removed")?.data).toEqual({
        removed: ["exif"],
      });
      expect(admitted.value.bytes.length).toBeLessThan(tiff.length);
      const again = await admitAsset(admitted.value.bytes);
      expect(again.ok && again.value.ref.id).toBe(admitted.value.ref.id);
    }
  });

  it("S-H2: thumbnail strip lists over the cap remove the block", () => {
    // IFD0 links IFD1, whose StripOffsets and StripByteCounts each hold MAX_EXIF_WORK LONGs.
    const count = MAX_EXIF_WORK;
    const ifd0 = 8;
    const ifd1 = ifd0 + 2 + 4;
    const offsets = ifd1 + 2 + 2 * 12 + 4;
    const lengths = offsets + count * 4;
    const tiff = new Uint8Array(lengths + count * 4);
    const view = new DataView(tiff.buffer);
    tiff.set(ascii("II"));
    view.setUint16(2, 42, true);
    view.setUint32(4, ifd0, true);
    view.setUint16(ifd0, 0, true);
    view.setUint32(ifd0 + 2, ifd1, true);
    view.setUint16(ifd1, 2, true);
    [
      [0x0111, offsets],
      [0x0117, lengths],
    ].forEach(([tag, at], i) => {
      const entry = ifd1 + 2 + i * 12;
      view.setUint16(entry, tag!, true);
      view.setUint16(entry + 2, TYPE_LONG, true);
      view.setUint32(entry + 4, count, true);
      view.setUint32(entry + 8, at!, true);
    });
    expect(cleanExif(tiff)).toBeUndefined();
  });
});
