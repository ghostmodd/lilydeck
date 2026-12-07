/**
 * Binary test files for the tools that move bytes (`asset_add`, `deck_import`,
 * `deck_export`), built at test time.
 *
 * - `geotaggedJpeg()`: a 16×8 baseline grayscale JPEG with an EXIF block that carries a GPS
 *   IFD; `GPS_LATITUDE_BYTES` are the bytes of its latitude, which the gate must remove.
 * - `zipArchive(entries)`: a ZIP file, entries stored or deflated.
 * - `zipBomb(name)`: one entry of 4 MiB of zeros deflated to a few KiB: its compression ratio
 *   is far above the core's default limit of 100. The name is the first part a reader
 *   inflates: `_rels/.rels` for pptx (default), `deck.json` for a container.
 * - `fromBase64(text)`: decoding for blobs of results.
 */
import { crc32, deflateRawSync } from "node:zlib";

const u16 = (n: number) => Uint8Array.of(n >> 8, n & 0xff);
const u32 = (n: number) => Uint8Array.of(n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff);
const ascii = (text: string) => new TextEncoder().encode(text);

export function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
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

/** 48°51'24.12" as three RATIONAL values, big-endian. */
export const GPS_LATITUDE_BYTES = concat(...[48, 1, 51, 1, 2412, 100].map(u32));

/** Big-endian TIFF: IFD0 with a GPS link, then a GPS IFD with latitude reference and value. */
function gpsTiff(): Uint8Array {
  const gpsAt = 8 + 2 + 12 + 4;
  const ifd0 = concat(u16(1), u16(0x8825), u16(4), u32(1), u32(gpsAt), u32(0));
  const dataAt = gpsAt + 2 + 2 * 12 + 4;
  const gps = concat(
    u16(2),
    concat(u16(0x0001), u16(2), u32(2), ascii("N"), new Uint8Array(3)),
    concat(u16(0x0002), u16(5), u32(3), u32(dataAt)),
    u32(0),
    GPS_LATITUDE_BYTES,
  );
  return concat(ascii("MM"), u16(42), u32(8), ifd0, gps);
}

const segment = (marker: number, payload: Uint8Array) =>
  concat(Uint8Array.of(0xff, marker), u16(payload.length + 2), payload);

/** A 16×8 grayscale baseline JPEG (two flat 8×8 blocks) with EXIF GPS right after SOI. */
export function geotaggedJpeg(): Uint8Array {
  const quant = new Uint8Array(65).fill(1);
  quant[0] = 0;
  quant[1] = 16;
  const huffman = (symbol: number, tableClass: number) =>
    Uint8Array.of(tableClass, 1, ...new Uint8Array(15), symbol);
  return concat(
    Uint8Array.of(0xff, 0xd8),
    segment(0xe1, concat(ascii("Exif\0\0"), gpsTiff())),
    segment(0xdb, quant),
    segment(0xc0, Uint8Array.of(8, 0, 8, 0, 16, 1, 1, 0x11, 0)),
    segment(0xc4, huffman(6, 0x00)),
    segment(0xc4, huffman(0, 0x10)),
    segment(0xda, Uint8Array.of(1, 1, 0, 0, 63, 0)),
    Uint8Array.of(0x40, 0x3e),
    Uint8Array.of(0xff, 0xd9),
  );
}

const le16 = (n: number) => Uint8Array.of(n & 0xff, n >> 8);
const le32 = (n: number) => Uint8Array.of(n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24);

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  deflate?: boolean;
}

/** A plain ZIP archive (no data descriptors, no ZIP64). */
export function zipArchive(entries: readonly ZipEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = ascii(entry.name);
    const body = entry.deflate === true ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
    const common = concat(
      le16(20),
      le16(0),
      le16(entry.deflate === true ? 8 : 0),
      le16(0),
      le16(0x21),
      le32(crc32(entry.data)),
      le32(body.length),
      le32(entry.data.length),
      le16(name.length),
      le16(0),
    );
    const local = concat(le32(0x04034b50), common, name, body);
    centrals.push(
      concat(
        le32(0x02014b50),
        le16(20),
        common,
        le16(0),
        le16(0),
        le16(0),
        le32(0),
        le32(offset),
        name,
      ),
    );
    locals.push(local);
    offset += local.length;
  }
  const directory = concat(...centrals);
  const end = concat(
    le32(0x06054b50),
    le16(0),
    le16(0),
    le16(entries.length),
    le16(entries.length),
    le32(directory.length),
    le32(offset),
    le16(0),
  );
  return concat(...locals, directory, end);
}

export function zipBomb(name = "_rels/.rels"): Uint8Array {
  return zipArchive([{ name, data: new Uint8Array(4 * 1024 * 1024), deflate: true }]);
}

export const fromBase64 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "base64"));
