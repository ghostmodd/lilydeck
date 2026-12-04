// Acceptance criteria of 02-assets.md for the gate. Runs in Node and in the browser.
import { describe, expect, it } from "vitest";
import {
  ascii,
  CAMERA_MODEL,
  concat,
  DATE_TAKEN,
  exifSegment,
  gifComment,
  GIF_HEIGHT,
  GIF_WIDTH,
  gpsLatitudeBytes,
  indexOfBytes,
  JPEG_HEIGHT,
  JPEG_WIDTH,
  liveVideo,
  PNG_SIGNATURE,
  pngChunk,
  pngHeader,
  referenceGif,
  referenceJpeg,
  referencePng,
  tinyGif,
  tinyJpeg,
  tinyPng,
  xmpPacket,
} from "../../test/support/images.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import { admitAsset, type AdmittedAsset } from "./gate.ts";

async function admitted(bytes: Uint8Array): Promise<AdmittedAsset & { diagnostics: Diagnostic[] }> {
  const result = await admitAsset(bytes);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return { ...result.value, diagnostics: result.diagnostics };
}

async function rejected(bytes: Uint8Array, options = {}): Promise<Diagnostic[]> {
  const result = await admitAsset(bytes, options);
  expect(result.ok).toBe(false);
  return result.diagnostics;
}

const has = (bytes: Uint8Array, text: string | Uint8Array) =>
  indexOfBytes(bytes, typeof text === "string" ? ascii(text) : text) >= 0;

const canDecode = typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function";

async function decode(bytes: Uint8Array, type: string): Promise<Uint8ClampedArray> {
  const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("no 2d context");
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
}

const REFERENCES = [
  { name: "jpeg", type: "image/jpeg", build: referenceJpeg },
  { name: "png", type: "image/png", build: referencePng },
  { name: "gif", type: "image/gif", build: referenceGif },
] as const;

describe("02 criterion: reference file with GPS and thumbnail, per format", () => {
  it("jpeg: GPS, thumbnail, XMP, Photoshop and MPF removed; orientation, model, date, ICC, comment kept", async () => {
    const input = referenceJpeg();
    const { ref, bytes, diagnostics } = await admitted(input);
    expect(ref.meta).toEqual({
      type: "image/jpeg",
      bytes: bytes.length,
      width: JPEG_WIDTH,
      height: JPEG_HEIGHT,
      orientation: 6,
    });
    expect(has(input, gpsLatitudeBytes())).toBe(true);
    expect(has(bytes, gpsLatitudeBytes())).toBe(false);
    // The embedded thumbnail is a second JPEG stream; only the image itself remains.
    expect(indexOfBytes(bytes.subarray(2), Uint8Array.of(0xff, 0xd8))).toBe(-1);
    expect(has(bytes, "GPSLatitude")).toBe(false);
    expect(has(bytes, "GPSLongitude")).toBe(false);
    expect(has(bytes, "Photoshop")).toBe(false);
    expect(has(bytes, "MPF\0")).toBe(false);
    expect(has(bytes, CAMERA_MODEL)).toBe(true);
    expect(has(bytes, DATE_TAKEN)).toBe(true);
    expect(has(bytes, "ICC_PROFILE")).toBe(true);
    expect(has(bytes, "JFIF")).toBe(true);
    expect(has(bytes, "kept comment")).toBe(true);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "asset/metadata-removed",
        severity: "info",
        data: {
          removed: [
            "exif-gps",
            "exif-thumbnail",
            "xmp",
            "xmp-extended",
            "mpf",
            "photoshop",
            "trailing-data",
          ],
        },
      }),
    ]);
  });

  it("png: GPS, thumbnail, XMP and trailing bytes removed; orientation, model, date, text kept", async () => {
    const input = referencePng();
    const { ref, bytes, diagnostics } = await admitted(input);
    expect(ref.meta).toEqual({
      type: "image/png",
      bytes: bytes.length,
      width: 4,
      height: 3,
      orientation: 3,
    });
    expect(has(input, gpsLatitudeBytes(true))).toBe(true);
    expect(has(bytes, gpsLatitudeBytes(true))).toBe(false);
    expect(indexOfBytes(bytes, Uint8Array.of(0xff, 0xd8))).toBe(-1);
    expect(has(bytes, "XML:com.adobe.xmp")).toBe(false);
    expect(has(bytes, CAMERA_MODEL)).toBe(true);
    expect(has(bytes, DATE_TAKEN)).toBe(true);
    expect(has(bytes, "kept comment")).toBe(true);
    expect(has(bytes, "trailing junk")).toBe(false);
    expect(diagnostics[0]?.data).toEqual({
      removed: ["trailing-data", "exif-gps", "exif-thumbnail", "xmp"],
    });
  });

  it("gif: XMP (the only place for GPS and a thumbnail) and trailing bytes removed; comment and animation kept", async () => {
    const input = referenceGif();
    const { ref, bytes, diagnostics } = await admitted(input);
    expect(ref.meta).toEqual({
      type: "image/gif",
      bytes: bytes.length,
      width: GIF_WIDTH,
      height: GIF_HEIGHT,
    });
    expect(has(input, xmpPacket())).toBe(true);
    expect(has(bytes, "XMP DataXMP")).toBe(false);
    expect(has(bytes, "GPSLatitude")).toBe(false);
    expect(has(bytes, "kept comment")).toBe(true);
    expect(has(bytes, Uint8Array.of(0x21, 0xf9, 4))).toBe(true);
    expect(has(bytes, "trailing junk")).toBe(false);
    expect(diagnostics[0]?.data).toEqual({ removed: ["xmp", "trailing-data"] });
  });

  for (const { name, type, build } of REFERENCES) {
    it.runIf(canDecode)(
      `${name}: the browser decodes the cleaned file to the same pixels`,
      async () => {
        const input = build();
        const { bytes } = await admitted(input);
        const [before, after] = await Promise.all([decode(input, type), decode(bytes, type)]);
        expect(after.length).toBeGreaterThan(0);
        expect(Array.from(after)).toEqual(Array.from(before));
      },
    );
  }
});

describe("02 criterion: JPEG with a video appended after EOI leaves the gate without the tail", () => {
  it("drops everything after EOI", async () => {
    const plain = tinyJpeg();
    const { bytes, diagnostics } = await admitted(concat(plain, liveVideo()));
    expect(bytes).toEqual(plain);
    expect(diagnostics[0]?.data).toEqual({ removed: ["trailing-data"] });
  });
});

describe("02 criterion: a cleaned file passes the gate again without a byte changed", () => {
  for (const { name, build } of REFERENCES) {
    it(name, async () => {
      const first = await admitted(build());
      const second = await admitted(first.bytes);
      expect(second.bytes).toEqual(first.bytes);
      expect(second.ref).toEqual(first.ref);
      expect(second.diagnostics).toEqual([]);
    });
  }

  it("a clean file gets no diagnostics and is returned as a copy", async () => {
    const input = tinyPng();
    const { bytes, diagnostics } = await admitted(input);
    expect(bytes).toEqual(input);
    expect(bytes).not.toBe(input);
    expect(diagnostics).toEqual([]);
  });
});

describe("02 criterion: a file named .png with a JPEG signature gets image/jpeg", () => {
  it("the type comes from the signature only", async () => {
    const file = new File([Uint8Array.from(tinyJpeg())], "photo.png", { type: "image/png" });
    const { ref } = await admitted(new Uint8Array(await file.arrayBuffer()));
    expect(ref.meta.type).toBe("image/jpeg");
  });
});

describe("02 criterion: PNG declaring 40000×40000 is rejected with asset/too-many-pixels without decoding", () => {
  it("rejects on IHDR alone; the IDAT is not even valid zlib", async () => {
    const bomb = concat(
      PNG_SIGNATURE,
      pngHeader(40000, 40000),
      pngChunk("IDAT", ascii("not zlib")),
      pngChunk("IEND", new Uint8Array(0)),
    );
    const diagnostics = await rejected(bomb);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "asset/too-many-pixels",
        data: { width: 40000, height: 40000, maxPixels: 50_000_000, maxDimension: 30_000 },
      }),
    ]);
  });

  it("checks maxDimension and maxPixels separately", async () => {
    const wide = (await rejected(tinyPng(), { limits: { maxDimension: 3 } }))[0];
    expect(wide?.code).toBe("asset/too-many-pixels");
    const many = (await rejected(tinyPng(), { limits: { maxPixels: 11 } }))[0];
    expect(many?.code).toBe("asset/too-many-pixels");
    expect((await admitAsset(tinyPng(), { limits: { maxPixels: 12 } })).ok).toBe(true);
  });

  it("GIF frames reaching past the logical screen count against the limits", async () => {
    const gif = tinyGif();
    // Move the image descriptor's left edge (after header, palette) far to the right.
    const descriptor = indexOfBytes(gif, Uint8Array.of(0x2c, 0, 0, 0, 0));
    const hostile = gif.slice();
    hostile[descriptor + 1] = 0xff;
    hostile[descriptor + 2] = 0xff;
    const diagnostics = await rejected(hostile, { limits: { maxDimension: 30_000 } });
    expect(diagnostics[0]?.code).toBe("asset/too-many-pixels");
  });
});

describe("gate steps (02 «Ворота»)", () => {
  it("step 1: over maxBytes is asset/too-large before anything else", async () => {
    const diagnostics = await rejected(ascii("not an image at all"), { limits: { maxBytes: 4 } });
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "asset/too-large", data: { bytes: 19, maxBytes: 4 } }),
    ]);
  });

  it("step 2: an unknown signature without a processor is asset/unsupported-type", async () => {
    for (const bytes of [ascii("BM fake bitmap"), ascii("<svg/>"), new Uint8Array(0)]) {
      expect((await rejected(bytes))[0]?.code).toBe("asset/unsupported-type");
    }
  });

  it("step 2: the processor converts once and the result passes the gate with asset/converted", async () => {
    const png = tinyPng();
    const result = await admitAsset(ascii("RIFF....WEBP"), {
      processor: { convert: async () => png },
    });
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "asset/converted",
        severity: "info",
        data: { type: "image/png" },
      }),
    ]);
  });

  it("step 2: the converted bytes pass the whole gate, cleaning included", async () => {
    const result = await admitAsset(ascii("RIFF....WEBP"), {
      processor: { convert: async () => referenceJpeg() },
    });
    expect(result.diagnostics.map((d) => d.code)).toEqual([
      "asset/converted",
      "asset/metadata-removed",
    ]);
  });

  it("step 2: undefined, a throw or another unsupported result of the processor is asset/unsupported-type", async () => {
    const convertors = [
      async () => undefined,
      async () => {
        throw new Error("host failure");
      },
      async () => ascii("still not an image"),
    ];
    for (const convert of convertors) {
      let calls = 0;
      const diagnostics = await rejected(ascii("RIFF....WEBP"), {
        processor: {
          convert: async () => {
            calls++;
            return convert();
          },
        },
      });
      expect(diagnostics.map((d) => d.code)).toEqual(["asset/unsupported-type"]);
      expect(calls).toBe(1);
    }
  });

  it("step 2: a supported file never reaches the processor", async () => {
    let calls = 0;
    const result = await admitAsset(tinyGif(), {
      processor: {
        convert: async () => {
          calls++;
          return undefined;
        },
      },
    });
    expect(result.ok).toBe(true);
    expect(calls).toBe(0);
  });

  it("step 3: a converted file that is corrupt is asset/corrupt", async () => {
    const diagnostics = await rejected(ascii("RIFF....WEBP"), {
      processor: { convert: async () => tinyPng().subarray(0, 40) },
    });
    expect(diagnostics.map((d) => d.code)).toEqual(["asset/corrupt"]);
  });

  it("step 7: the id is the first 32 hex characters of SHA-256 of the cleaned bytes", async () => {
    const { ref } = await admitted(tinyGif());
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", Uint8Array.from(tinyGif())),
    );
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    expect(ref.id).toBe(hex.slice(0, 32));
  });

  it("orientation 1 or an invalid value is omitted", async () => {
    for (const orientation of [1, 0, 9]) {
      const { ref } = await admitted(tinyJpeg([exifSegment({ orientation })]));
      expect(ref.meta.orientation).toBeUndefined();
    }
  });

  it("a comment-only GIF passes unchanged", async () => {
    const gif = tinyGif([gifComment("hello")]);
    expect((await admitted(gif)).bytes).toEqual(gif);
  });
});

/**
 * Pinned results of the reference files. The same values are expected in Node and in the
 * browser, so the gate gives the same result in both.
 */
const PINNED: Record<(typeof REFERENCES)[number]["name"], { id: string; bytes: number }> = {
  jpeg: { id: "8bf2260e55e89d10a32936aeeb1c4e83", bytes: 565 },
  png: { id: "f2e6d912b7b760a2812951751cdfafe8", bytes: 497 },
  gif: { id: "1cb445571112e0baa3172b491a9bd2f0", bytes: 68 },
};

describe("02 criterion: the gate gives the same result in Node and in the browser on the same reference files", () => {
  for (const { name, build } of REFERENCES) {
    it(name, async () => {
      const { ref } = await admitted(build());
      expect({ id: ref.id, bytes: ref.meta.bytes }).toEqual(PINNED[name]);
    });
  }
});
