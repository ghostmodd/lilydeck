// Generator of tiny reference images for the asset gate tests (11-testing "Тестовые данные").
// Every file is built byte by byte here at test time: valid PNG, baseline JPEG and GIF
// images that browsers decode, plus the metadata blocks the gate must clean.
import { zlibSync } from "fflate";
import { ascii } from "../../src/assets/bytes.ts";
import { crc32 } from "../../src/internal/crc32.ts";

export { ascii };

export function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/** Index of `needle` in `haystack`, or -1. */
export function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const u16 = (n: number, le = false) => {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, le);
  return b;
};
const u32 = (n: number, le = false) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, le);
  return b;
};

// ---------------------------------------------------------------------------------------
// EXIF (TIFF)

export const CAMERA_MODEL = "LiliCam X1";
export const DATE_TAKEN = "2026:12:03 10:20:30";
/** GPS latitude 48°51'24.12" as RATIONAL values; their bytes must vanish after cleaning. */
const GPS_LATITUDE = [48, 1, 51, 1, 2412, 100];

export interface ExifSpec {
  orientation?: number;
  model?: string;
  dateTaken?: string;
  gps?: boolean;
  /** Thumbnail bytes referenced from IFD1. */
  thumbnail?: Uint8Array;
  littleEndian?: boolean;
}

interface Tag {
  tag: number;
  type: 2 | 3 | 4 | 5;
  values: string | number[];
}

function tagValue(t: Tag, le: boolean): { count: number; bytes: Uint8Array } {
  if (typeof t.values === "string") {
    const bytes = ascii(`${t.values}\0`);
    return { count: bytes.length, bytes };
  }
  const size = t.type === 3 ? 2 : 4;
  const bytes = concat(...t.values.map((n) => (size === 2 ? u16(n, le) : u32(n, le))));
  return { count: t.type === 5 ? t.values.length / 2 : t.values.length, bytes };
}

function ifdSize(tags: readonly Tag[]): number {
  let size = 2 + tags.length * 12 + 4;
  for (const t of tags) {
    const { bytes } = tagValue(t, false);
    if (bytes.length > 4) size += bytes.length;
  }
  return size;
}

function writeIfd(tags: readonly Tag[], at: number, next: number, le: boolean): Uint8Array {
  const out = new Uint8Array(ifdSize(tags));
  const view = new DataView(out.buffer);
  view.setUint16(0, tags.length, le);
  let data = 2 + tags.length * 12 + 4;
  tags.forEach((t, i) => {
    const e = 2 + i * 12;
    const { count, bytes } = tagValue(t, le);
    view.setUint16(e, t.tag, le);
    view.setUint16(e + 2, t.type, le);
    view.setUint32(e + 4, count, le);
    if (bytes.length <= 4) {
      out.set(bytes, e + 8);
    } else {
      view.setUint32(e + 8, at + data, le);
      out.set(bytes, data);
      data += bytes.length;
    }
  });
  view.setUint32(2 + tags.length * 12, next, le);
  return out;
}

/** A TIFF block with IFD0 (model, orientation, Exif and GPS links), Exif IFD, GPS IFD and IFD1. */
export function buildTiff(spec: ExifSpec): Uint8Array {
  const le = spec.littleEndian ?? false;
  const ifd0: Tag[] = [];
  if (spec.model !== undefined) ifd0.push({ tag: 0x0110, type: 2, values: spec.model });
  if (spec.orientation !== undefined)
    ifd0.push({ tag: 0x0112, type: 3, values: [spec.orientation] });
  const exifLink: Tag = { tag: 0x8769, type: 4, values: [0] };
  const gpsLink: Tag = { tag: 0x8825, type: 4, values: [0] };
  const exifIfd: Tag[] =
    spec.dateTaken === undefined ? [] : [{ tag: 0x9003, type: 2, values: spec.dateTaken }];
  if (exifIfd.length > 0) ifd0.push(exifLink);
  if (spec.gps === true) ifd0.push(gpsLink);
  const gpsIfd: Tag[] = [
    { tag: 0x0001, type: 2, values: "N" },
    { tag: 0x0002, type: 5, values: GPS_LATITUDE },
  ];
  const thumb = spec.thumbnail;
  const thumbOffset: Tag = { tag: 0x0201, type: 4, values: [0] };
  const ifd1: Tag[] =
    thumb === undefined
      ? []
      : [
          { tag: 0x0103, type: 3, values: [6] },
          thumbOffset,
          { tag: 0x0202, type: 4, values: [thumb.length] },
        ];

  const o0 = 8;
  const oExif = o0 + ifdSize(ifd0);
  const oGps = oExif + (exifIfd.length > 0 ? ifdSize(exifIfd) : 0);
  const o1 = oGps + (spec.gps === true ? ifdSize(gpsIfd) : 0);
  const oThumb = o1 + (thumb === undefined ? 0 : ifdSize(ifd1));
  exifLink.values = [oExif];
  gpsLink.values = [oGps];
  thumbOffset.values = [oThumb];

  return concat(
    ascii(le ? "II" : "MM"),
    u16(42, le),
    u32(o0, le),
    writeIfd(ifd0, o0, thumb === undefined ? 0 : o1, le),
    exifIfd.length > 0 ? writeIfd(exifIfd, oExif, 0, le) : new Uint8Array(0),
    spec.gps === true ? writeIfd(gpsIfd, oGps, 0, le) : new Uint8Array(0),
    thumb === undefined ? new Uint8Array(0) : writeIfd(ifd1, o1, 0, le),
    thumb ?? new Uint8Array(0),
  );
}

/** Bytes of the GPS latitude values as written by `buildTiff`. */
export function gpsLatitudeBytes(littleEndian = false): Uint8Array {
  return concat(...GPS_LATITUDE.map((n) => u32(n, littleEndian)));
}

/** An XMP packet with GPS coordinates and a thumbnail, as phones write it. */
export function xmpPacket(): Uint8Array {
  return ascii(
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="48,51.402N"' +
      ' xmlns:xmpGImg="http://ns.adobe.com/xap/1.0/g/img/" xmpGImg:image="VGh1bWJuYWls"/>' +
      '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
  );
}

// ---------------------------------------------------------------------------------------
// JPEG

export function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  return concat(Uint8Array.of(0xff, marker), u16(payload.length + 2), payload);
}

export const JPEG_WIDTH = 16;
export const JPEG_HEIGHT = 8;

/**
 * Baseline grayscale JPEG of 16×8 pixels: two 8×8 blocks with flat values 192 and 128.
 * Huffman tables have one code each (DC category 6, AC end-of-block), so the scan is two
 * bytes. `extra` segments go right after SOI.
 */
export function tinyJpeg(extra: readonly Uint8Array[] = [], trailing?: Uint8Array): Uint8Array {
  const quant = new Uint8Array(65).fill(1);
  quant[0] = 0x00;
  quant[1] = 16;
  const bits = (symbol: number, tableClass: number) =>
    Uint8Array.of(tableClass, 1, ...new Uint8Array(15), symbol);
  return concat(
    Uint8Array.of(0xff, 0xd8),
    ...extra,
    jpegSegment(0xdb, quant),
    jpegSegment(0xc0, Uint8Array.of(8, 0, JPEG_HEIGHT, 0, JPEG_WIDTH, 1, 1, 0x11, 0)),
    jpegSegment(0xc4, bits(6, 0x00)),
    jpegSegment(0xc4, bits(0, 0x10)),
    jpegSegment(0xda, Uint8Array.of(1, 1, 0x00, 0, 63, 0)),
    Uint8Array.of(0x40, 0x3e),
    Uint8Array.of(0xff, 0xd9),
    trailing ?? new Uint8Array(0),
  );
}

export function exifSegment(spec: ExifSpec): Uint8Array {
  return jpegSegment(0xe1, concat(ascii("Exif\0\0"), buildTiff(spec)));
}

export function xmpSegment(): Uint8Array {
  return jpegSegment(0xe1, concat(ascii("http://ns.adobe.com/xap/1.0/\0"), xmpPacket()));
}

export function extendedXmpSegment(): Uint8Array {
  const guid = ascii("0123456789ABCDEF0123456789ABCDEF");
  const body = ascii("<rdf:Description exif:GPSLongitude='2,21.03E'/>");
  return jpegSegment(
    0xe1,
    concat(ascii("http://ns.adobe.com/xmp/extension/\0"), guid, u32(body.length), u32(0), body),
  );
}

export function photoshopSegment(): Uint8Array {
  return jpegSegment(0xed, concat(ascii("Photoshop 3.0\0"), ascii("8BIM"), u16(0x0404), u32(0)));
}

export function mpfSegment(): Uint8Array {
  return jpegSegment(0xe2, concat(ascii("MPF\0"), ascii("MM"), u16(42), u32(8)));
}

export const jfifSegment = () =>
  jpegSegment(0xe0, concat(ascii("JFIF\0"), Uint8Array.of(1, 1, 0, 0, 1, 0, 1, 0, 0)));
export const iccSegment = () =>
  jpegSegment(0xe2, concat(ascii("ICC_PROFILE\0"), Uint8Array.of(1, 1), ascii("fake-profile")));
export const commentSegment = (text: string) => jpegSegment(0xfe, ascii(text));

/** Bytes a "live photo" appends after EOI: an MP4 header followed by data. */
export function liveVideo(): Uint8Array {
  return concat(u32(24), ascii("ftypmp42"), new Uint8Array(64).fill(0x5a));
}

/** The JPEG reference file: EXIF with GPS and thumbnail, XMP, extended XMP, Photoshop, MPF, video tail. */
export function referenceJpeg(): Uint8Array {
  return tinyJpeg(
    [
      jfifSegment(),
      exifSegment({
        orientation: 6,
        model: CAMERA_MODEL,
        dateTaken: DATE_TAKEN,
        gps: true,
        thumbnail: tinyJpeg(),
      }),
      xmpSegment(),
      extendedXmpSegment(),
      iccSegment(),
      mpfSegment(),
      photoshopSegment(),
      commentSegment("kept comment"),
    ],
    liveVideo(),
  );
}

// ---------------------------------------------------------------------------------------
// PNG

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const body = concat(ascii(type), data);
  return concat(u32(data.length), body, u32(crc32(body)));
}

export const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

export function pngHeader(width: number, height: number): Uint8Array {
  return pngChunk("IHDR", concat(u32(width), u32(height), Uint8Array.of(8, 2, 0, 0, 0)));
}

/** RGB PNG of `width × height` with a deterministic color pattern; `extra` chunks before IDAT. */
export function tinyPng(
  extra: readonly Uint8Array[] = [],
  trailing?: Uint8Array,
  width = 4,
  height = 3,
): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * (1 + width * 3) + 1 + x * 3;
      raw[p] = (x * 70) & 0xff;
      raw[p + 1] = (y * 110) & 0xff;
      raw[p + 2] = ((x + y) * 50) & 0xff;
    }
  }
  return concat(
    PNG_SIGNATURE,
    pngHeader(width, height),
    ...extra,
    pngChunk("IDAT", zlibSync(raw)),
    pngChunk("IEND", new Uint8Array(0)),
    trailing ?? new Uint8Array(0),
  );
}

export function xmpChunk(): Uint8Array {
  return pngChunk("iTXt", concat(ascii("XML:com.adobe.xmp\0\0\0\0\0"), xmpPacket()));
}

export function textChunk(keyword: string, text: string): Uint8Array {
  return pngChunk("tEXt", ascii(`${keyword}\0${text}`));
}

/** The PNG reference file: eXIf with GPS and thumbnail, XMP, a text chunk and trailing bytes. */
export function referencePng(): Uint8Array {
  return tinyPng(
    [
      pngChunk(
        "eXIf",
        buildTiff({
          orientation: 3,
          model: CAMERA_MODEL,
          dateTaken: DATE_TAKEN,
          gps: true,
          thumbnail: tinyJpeg(),
          littleEndian: true,
        }),
      ),
      xmpChunk(),
      textChunk("Comment", "kept comment"),
    ],
    ascii("trailing junk"),
  );
}

// ---------------------------------------------------------------------------------------
// GIF

export const GIF_WIDTH = 4;
export const GIF_HEIGHT = 2;

/** LZW codes of `indices` with a clear code every two pixels, so the code width stays 3 bits. */
function lzw(indices: readonly number[]): Uint8Array {
  const clear = 4;
  const end = 5;
  const codes: number[] = [];
  indices.forEach((index, i) => {
    if (i % 2 === 0) codes.push(clear);
    codes.push(index);
  });
  codes.push(end);
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const code of codes) {
    acc |= code << bits;
    bits += 3;
    while (bits >= 8) {
      bytes.push(acc & 0xff);
      acc >>= 8;
      bits -= 8;
    }
  }
  if (bits > 0) bytes.push(acc & 0xff);
  return Uint8Array.from(bytes);
}

/** Data sub-blocks of at most 255 bytes, with the terminator. */
export function subBlocks(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < data.length; i += 255) {
    const chunk = data.subarray(i, i + 255);
    parts.push(Uint8Array.of(chunk.length), chunk);
  }
  return concat(...parts, Uint8Array.of(0));
}

/** GIF89a of 4×2 pixels with a 4-color palette; `extra` blocks go before the image. */
export function tinyGif(extra: readonly Uint8Array[] = [], trailing?: Uint8Array): Uint8Array {
  const palette = Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255);
  const pixels = [0, 1, 2, 3, 3, 2, 1, 0];
  return concat(
    ascii("GIF89a"),
    u16(GIF_WIDTH, true),
    u16(GIF_HEIGHT, true),
    Uint8Array.of(0x81, 0, 0),
    palette,
    ...extra,
    Uint8Array.of(0x2c),
    u16(0, true),
    u16(0, true),
    u16(GIF_WIDTH, true),
    u16(GIF_HEIGHT, true),
    Uint8Array.of(0, 2),
    subBlocks(lzw(pixels)),
    Uint8Array.of(0x3b),
    trailing ?? new Uint8Array(0),
  );
}

export function gifComment(text: string): Uint8Array {
  return concat(Uint8Array.of(0x21, 0xfe), subBlocks(ascii(text)));
}

/** XMP application extension as Adobe writes it: the raw packet and the 258-byte magic trailer. */
export function gifXmp(): Uint8Array {
  const trailer = new Uint8Array(258);
  trailer[0] = 1;
  for (let j = 1; j < 256; j++) trailer[j] = 256 - j;
  return concat(Uint8Array.of(0x21, 0xff, 11), ascii("XMP DataXMP"), xmpPacket(), trailer);
}

/** Graphic control extension: animation timing, kept by the gate. */
export function gifControl(): Uint8Array {
  return Uint8Array.of(0x21, 0xf9, 4, 0, 10, 0, 0, 0);
}

/** The GIF reference file: GPS and thumbnail can only live in XMP; a comment and a tail. */
export function referenceGif(): Uint8Array {
  return tinyGif([gifComment("kept comment"), gifXmp(), gifControl()], ascii("trailing junk"));
}
