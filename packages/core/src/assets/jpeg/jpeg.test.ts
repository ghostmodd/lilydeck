// JPEG walker: structure, dimensions and cleaning (02-assets.md, "Ворота", "Чистка").
import { describe, expect, it } from "vitest";
import {
  ascii,
  buildTiff,
  concat,
  exifSegment,
  jpegSegment,
  liveVideo,
  referenceJpeg,
  tinyJpeg,
} from "../../../test/support/images.ts";
import { MAX_BLOCKS } from "../format.ts";
import { admitAsset } from "../gate.ts";
import { JPEG_FORMAT } from "./jpeg.ts";

const problemOf = (bytes: Uint8Array) => {
  const walked = JPEG_FORMAT.walk(bytes);
  return walked.ok ? undefined : walked.problem;
};

/** Offset of the first byte of segment `marker` in `bytes`. */
const markerAt = (bytes: Uint8Array, marker: number) => {
  for (let i = 0; i + 1 < bytes.length; i++)
    if (bytes[i] === 0xff && bytes[i + 1] === marker) return i;
  throw new Error("marker not found");
};

describe("02 criterion: files truncated in the middle of a block are asset/corrupt (jpeg)", () => {
  it("every cut inside the image, up to the last byte of EOI", async () => {
    const file = referenceJpeg();
    const imageEnd = file.length - liveVideo().length;
    for (let cut = 3; cut < imageEnd; cut++) {
      const result = await admitAsset(file.subarray(0, cut));
      expect(
        result.diagnostics.map((d) => d.code),
        `cut at ${cut}`,
      ).toEqual(["asset/corrupt"]);
    }
  });
});

describe("jpeg structure", () => {
  it("reads the size from SOF", () => {
    const walked = JPEG_FORMAT.walk(tinyJpeg());
    expect(walked.ok && [walked.image.width, walked.image.height]).toEqual([16, 8]);
  });

  it("rejects a missing frame header, a scan before it and a missing scan", () => {
    const jpeg = tinyJpeg();
    const sof = markerAt(jpeg, 0xc0);
    const withoutSof = concat(jpeg.subarray(0, sof), jpeg.subarray(sof + 13));
    expect(problemOf(withoutSof)).toBe("scan before the frame header");
    const sos = markerAt(jpeg, 0xda);
    const withoutScan = concat(jpeg.subarray(0, sos), Uint8Array.of(0xff, 0xd9));
    expect(problemOf(withoutScan)).toBe("missing SOS segment");
    const headerOnly = concat(
      Uint8Array.of(0xff, 0xd8),
      jpegSegment(0xfe, ascii("x")),
      Uint8Array.of(0xff, 0xd9),
    );
    expect(problemOf(headerOnly)).toBe("missing SOF segment");
  });

  it("rejects garbage between segments, a short length, a second SOI and a zero size", () => {
    const jpeg = tinyJpeg();
    const sof = markerAt(jpeg, 0xc0);
    expect(problemOf(concat(jpeg.subarray(0, sof), ascii("x"), jpeg.subarray(sof)))).toMatch(
      /expected a marker/,
    );
    expect(
      problemOf(concat(jpeg.subarray(0, 2), Uint8Array.of(0xff, 0xfe, 0, 1), jpeg.subarray(2))),
    ).toMatch(/truncated/);
    expect(
      problemOf(concat(jpeg.subarray(0, 2), Uint8Array.of(0xff, 0xd8), jpeg.subarray(2))),
    ).toMatch(/unexpected marker/);
    const zero = jpeg.slice();
    zero[sof + 5] = 0;
    zero[sof + 6] = 0;
    expect(problemOf(zero)).toBe("SOF declares a zero dimension");
  });

  it("accepts fill bytes before markers, stuffed bytes and restart markers in the scan", () => {
    const jpeg = tinyJpeg();
    const sof = markerAt(jpeg, 0xc0);
    const filled = concat(jpeg.subarray(0, sof), Uint8Array.of(0xff, 0xff), jpeg.subarray(sof));
    expect(problemOf(filled)).toBeUndefined();
    const eoi = jpeg.length - 2;
    const scan = concat(
      jpeg.subarray(0, eoi),
      Uint8Array.of(0xff, 0x00, 0xff, 0xd0, 0x12),
      jpeg.subarray(eoi),
    );
    expect(problemOf(scan)).toBeUndefined();
  });
});

describe("jpeg cleaning", () => {
  it("a GPS-only EXIF block is cleaned in place: the file keeps its length", async () => {
    const jpeg = tinyJpeg([exifSegment({ orientation: 8, gps: true })]);
    const result = await admitAsset(jpeg);
    expect(result.ok && result.value.bytes.length).toBe(jpeg.length);
    expect(result.ok && result.value.ref.meta.orientation).toBe(8);
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif-gps"] });
  });

  it("an EXIF block that cannot be walked is removed whole", async () => {
    const broken = jpegSegment(
      0xe1,
      concat(ascii("Exif\0\0"), ascii("MM"), Uint8Array.of(0, 42, 0, 0, 0xff, 0xff)),
    );
    const result = await admitAsset(tinyJpeg([broken]));
    expect(result.ok && result.value.bytes).toEqual(tinyJpeg());
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif"] });
  });

  it("orientation comes from the first EXIF block", async () => {
    const result = await admitAsset(
      tinyJpeg([exifSegment({ orientation: 5 }), exifSegment({ orientation: 7 })]),
    );
    expect(result.ok && result.value.ref.meta.orientation).toBe(5);
  });

  it("an APP1 segment that is neither EXIF nor XMP is kept", async () => {
    const other = jpegSegment(0xe1, ascii("SomethingElse\0data"));
    const jpeg = tinyJpeg([other]);
    const result = await admitAsset(jpeg);
    expect(result.ok && result.value.bytes).toEqual(jpeg);
    expect(result.diagnostics).toEqual([]);
  });

  it("little-endian EXIF with a thumbnail only", async () => {
    const tiff = buildTiff({ orientation: 2, thumbnail: tinyJpeg(), littleEndian: true });
    const jpeg = tinyJpeg([jpegSegment(0xe1, concat(ascii("Exif\0\0"), tiff))]);
    const result = await admitAsset(jpeg);
    expect(result.ok && result.value.ref.meta.orientation).toBe(2);
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif-thumbnail"] });
  });
});

describe("S-L3: a flood of tiny blocks is asset/corrupt, not one record per two bytes (jpeg)", () => {
  /** `count` standalone RST0 markers right after SOI. */
  const flooded = (count: number) => {
    const base = tinyJpeg();
    const flood = new Uint8Array(count * 2);
    for (let i = 0; i < flood.length; i += 2) flood.set([0xff, 0xd0], i);
    return concat(base.subarray(0, 2), flood, base.subarray(2));
  };

  it("S-L3: standalone markers past MAX_BLOCKS segments", async () => {
    expect(problemOf(flooded(MAX_BLOCKS))).toBe(`more than ${MAX_BLOCKS} segments`);
    const result = await admitAsset(flooded(MAX_BLOCKS));
    expect(result.diagnostics.map((d) => d.code)).toEqual(["asset/corrupt"]);
  });

  it("S-L3: a few standalone markers between segments are still accepted", () => {
    expect(problemOf(flooded(8))).toBeUndefined();
  });
});
