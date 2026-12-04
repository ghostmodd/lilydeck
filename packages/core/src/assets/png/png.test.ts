// PNG walker: structure, dimensions and cleaning (02-assets.md, "Ворота", "Чистка").
import { describe, expect, it } from "vitest";
import {
  ascii,
  buildTiff,
  concat,
  PNG_SIGNATURE,
  pngChunk,
  pngHeader,
  referencePng,
  textChunk,
  tinyPng,
} from "../../../test/support/images.ts";
import { crc32 } from "../../internal/crc32.ts";
import { MAX_BLOCKS } from "../format.ts";
import { admitAsset } from "../gate.ts";
import { PNG_FORMAT } from "./png.ts";

const problemOf = (bytes: Uint8Array) => {
  const walked = PNG_FORMAT.walk(bytes);
  return walked.ok ? undefined : walked.problem;
};

const iend = pngChunk("IEND", new Uint8Array(0));
const idat = pngChunk("IDAT", ascii("x"));

describe("02 criterion: files truncated in the middle of a block are asset/corrupt (png)", () => {
  it("every cut inside the image, up to the last byte of IEND", async () => {
    const file = referencePng();
    const imageEnd = file.length - "trailing junk".length;
    for (let cut = 8; cut < imageEnd; cut++) {
      const result = await admitAsset(file.subarray(0, cut));
      expect(
        result.diagnostics.map((d) => d.code),
        `cut at ${cut}`,
      ).toEqual(["asset/corrupt"]);
    }
  });
});

describe("png structure", () => {
  it("reads the size from IHDR", () => {
    const walked = PNG_FORMAT.walk(tinyPng([], undefined, 7, 5));
    expect(walked.ok && [walked.image.width, walked.image.height]).toEqual([7, 5]);
  });

  it("rejects a first chunk other than IHDR, a second IHDR, no IDAT and a zero size", () => {
    expect(problemOf(concat(PNG_SIGNATURE, idat, pngHeader(1, 1), iend))).toBe(
      "first chunk is not IHDR",
    );
    expect(problemOf(concat(PNG_SIGNATURE, pngHeader(1, 1), pngHeader(1, 1), idat, iend))).toBe(
      "second IHDR chunk",
    );
    expect(problemOf(concat(PNG_SIGNATURE, pngHeader(1, 1), iend))).toBe("missing IDAT chunk");
    expect(problemOf(concat(PNG_SIGNATURE, pngHeader(0, 1), idat, iend))).toBe(
      "IHDR declares a zero dimension",
    );
  });

  it("rejects an invalid chunk type and a length over 2^31 − 1", () => {
    const badType = concat(PNG_SIGNATURE, pngHeader(1, 1), pngChunk("ID@T", ascii("x")), iend);
    expect(problemOf(badType)).toMatch(/invalid type/);
    const huge = concat(
      PNG_SIGNATURE,
      pngHeader(1, 1),
      Uint8Array.of(0x80, 0, 0, 0),
      ascii("IDAT"),
    );
    expect(problemOf(huge)).toMatch(/invalid length/);
  });
});

describe("png cleaning", () => {
  it("rewrites the eXIf chunk with a valid CRC", async () => {
    const result = await admitAsset(referencePng());
    if (!result.ok) throw new Error("rejected");
    const bytes = result.value.bytes;
    const at = bytes.findIndex(
      (_, i) =>
        bytes[i] === 0x65 &&
        bytes[i + 1] === 0x58 &&
        bytes[i + 2] === 0x49 &&
        bytes[i + 3] === 0x66,
    );
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const length = view.getUint32(at - 4);
    expect(view.getUint32(at + 4 + length)).toBe(crc32(bytes.subarray(at, at + 4 + length)));
  });

  it("an eXIf chunk with a JPEG-style Exif header is cleaned after the header", async () => {
    const tiff = buildTiff({ orientation: 4, gps: true });
    const png = tinyPng([pngChunk("eXIf", concat(ascii("Exif\0\0"), tiff))]);
    const result = await admitAsset(png);
    expect(result.ok && result.value.ref.meta.orientation).toBe(4);
    expect(result.ok && result.value.bytes.length).toBe(png.length);
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif-gps"] });
  });

  it("an eXIf chunk that cannot be walked is removed whole", async () => {
    const result = await admitAsset(tinyPng([pngChunk("eXIf", ascii("garbage"))]));
    expect(result.ok && result.value.bytes).toEqual(tinyPng());
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif"] });
  });

  it("a thumbnail with 200 000 strips does not throw; over MAX_EXIF_WORK the block goes whole (S-H2)", async () => {
    const strips = 200_000;
    const ifd1 = 8 + 2 + 4;
    const offsets = ifd1 + 2 + 2 * 12 + 4;
    const tiff = new Uint8Array(offsets + strips * 8);
    const view = new DataView(tiff.buffer);
    tiff.set(ascii("MM"));
    view.setUint16(2, 42);
    view.setUint32(4, 8);
    view.setUint32(8 + 2, ifd1); // IFD0: no entries, link to IFD1
    view.setUint16(ifd1, 2);
    for (const [i, tag, at] of [
      [0, 0x0111, offsets],
      [1, 0x0117, offsets + strips * 4],
    ] as const) {
      const e = ifd1 + 2 + i * 12;
      view.setUint16(e, tag);
      view.setUint16(e + 2, 4);
      view.setUint32(e + 4, strips);
      view.setUint32(e + 8, at);
    }
    const result = await admitAsset(tinyPng([pngChunk("eXIf", tiff)]));
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif"] });
  });

  it("an iTXt chunk with another keyword is kept", async () => {
    const png = tinyPng([pngChunk("iTXt", ascii("Description\0\0\0\0\0hello"))]);
    const result = await admitAsset(png);
    expect(result.ok && result.value.bytes).toEqual(png);
  });
});

describe("S-L3: a flood of tiny blocks is asset/corrupt (png)", () => {
  it("S-L3: more than MAX_BLOCKS chunks", () => {
    const empty = pngChunk("abCD", new Uint8Array(0));
    const flood = new Uint8Array(empty.length * MAX_BLOCKS);
    for (let i = 0; i < MAX_BLOCKS; i++) flood.set(empty, i * empty.length);
    expect(problemOf(tinyPng([flood]))).toBe(`more than ${MAX_BLOCKS} chunks`);
  });
});

describe("S-L4: ImageMagick raw profiles that copy EXIF, XMP or Photoshop blocks are removed", () => {
  const raw = (name: string) => `Raw profile type ${name}`;
  /** zTXt: keyword, NUL, compression method 0, then data the gate never inflates. */
  const zText = (keyword: string, text: string) =>
    pngChunk("zTXt", concat(ascii(`${keyword}\0\0`), ascii(text)));
  /** iTXt: keyword, NUL, uncompressed, no language tag and no translated keyword. */
  const iText = (keyword: string, text: string) =>
    pngChunk("iTXt", ascii(`${keyword}\0\0\0\0\0${text}`));
  const hex = "\nexif\n      12\n45786966000049492a000800";

  it("S-L4: tEXt, zTXt and iTXt raw profiles of exif, APP1, xmp, iptc and 8bim go", async () => {
    const png = tinyPng([
      textChunk(raw("exif"), hex),
      zText(raw("xmp"), "\nxmp\n 4\n3c783a78"),
      iText(raw("APP1"), hex),
      textChunk(raw("iptc"), "\niptc\n 2\n1c02"),
      zText(raw("8bim"), "\n8bim\n 2\n3842"),
    ]);
    const result = await admitAsset(png);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif", "xmp", "photoshop"] });
    expect(latin1(result.value.bytes)).not.toContain("Raw profile type");
    expect(result.value.bytes).toEqual(tinyPng());
  });

  it("S-L4: other raw profiles and text chunks stay", async () => {
    const kept = [
      textChunk(raw("icc"), "\nicc\n 2\n0000"),
      textChunk("Comment", "Raw profile type exif"),
      textChunk(raw("exifx"), "x"),
    ];
    const result = await admitAsset(tinyPng(kept));
    expect(result.ok && result.value.bytes).toEqual(tinyPng(kept));
    expect(result.diagnostics).toEqual([]);
  });
});

describe("N5: XMP in any text chunk and pre-standard EXIF chunks are removed", () => {
  const xmp = '<x:xmpmeta><rdf:Description exif:GPSLatitude="55,45.0N"/></x:xmpmeta>';
  const zText = (keyword: string, text: string) =>
    pngChunk("zTXt", concat(ascii(`${keyword}\0\0`), ascii(text)));
  const iText = (keyword: string, text: string) =>
    pngChunk("iTXt", ascii(`${keyword}\0\0\0\0\0${text}`));
  const cleaned = async (extra: Uint8Array[]) => {
    const result = await admitAsset(tinyPng(extra));
    expect(result.ok).toBe(true);
    return result;
  };

  it("N5: tEXt, zTXt and iTXt with the keyword XML:com.adobe.xmp go as xmp", async () => {
    for (const chunk of [
      textChunk("XML:com.adobe.xmp", xmp),
      zText("XML:com.adobe.xmp", xmp),
      iText("XML:com.adobe.xmp", xmp),
      textChunk("xml:COM.adobe.XMP", xmp),
      textChunk("XML:com.adobe.xmp ", xmp),
    ]) {
      const result = await cleaned([chunk]);
      expect(result.diagnostics[0]?.data).toEqual({ removed: ["xmp"] });
      expect(result.ok && result.value.bytes).toEqual(tinyPng());
    }
  });

  it("N5: exIf and zxIf chunks go as exif", async () => {
    const gps = buildTiff({ gps: true });
    for (const type of ["exIf", "zxIf"]) {
      const result = await cleaned([pngChunk(type, gps)]);
      expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif"] });
      expect(result.ok && result.value.bytes).toEqual(tinyPng());
    }
  });

  it("N5: trailing and leading spaces in a raw profile keyword do not hide it", async () => {
    const hex = "\nexif\n      12\n45786966000049492a000800";
    const result = await cleaned([
      textChunk("Raw profile type exif ", hex),
      zText("Raw profile type  xmp", hex),
      iText(" Raw profile type APP1  ", hex),
    ]);
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["exif", "xmp"] });
    expect(result.ok && result.value.bytes).toEqual(tinyPng());
  });

  it("N5: a text chunk with a similar keyword is kept", async () => {
    const kept = [textChunk("XML:com.adobe.xmp.x", "x"), textChunk("Raw profile type", "x")];
    const result = await admitAsset(tinyPng(kept));
    expect(result.ok && result.value.bytes).toEqual(tinyPng(kept));
    expect(result.diagnostics).toEqual([]);
  });
});

function latin1(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}
