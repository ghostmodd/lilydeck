// EXIF (TIFF structure) cleaning shared by the JPEG APP1 segment and the PNG eXIf chunk
// (02-assets.md, "Чистка"): the GPS directory and the thumbnail directory (IFD1) with its
// data are removed in place; every other tag stays. The block keeps its length.
import { u16be, u16le, u32be, u32le } from "./bytes.ts";
import type { Orientation, RemovedMetadata } from "./format.ts";

const TAG_ORIENTATION = 0x0112;
const TAG_GPS_IFD = 0x8825;
const TAG_STRIP_OFFSETS = 0x0111;
const TAG_STRIP_BYTE_COUNTS = 0x0117;
const TAG_THUMBNAIL_OFFSET = 0x0201;
const TAG_THUMBNAIL_LENGTH = 0x0202;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const ENTRY_SIZE = 12;
const HEADER_SIZE = 8;
/**
 * Work cap of one block: directories, entries and thumbnail values walked past IFD0 (S-H2).
 * Real GPS and IFD1 directories hold a few dozen entries; a block over the cap is removed
 * whole as `exif`, so crafted pointer loops cannot make the walk quadratic.
 */
export const MAX_EXIF_WORK = 4096;

/** Value sizes of the TIFF field types 1–13; unknown types are treated as inline. */
const TYPE_SIZES: Readonly<Record<number, number>> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
  13: 4,
};

export interface ExifCleaning {
  /** The cleaned block: the input itself if nothing was removed, otherwise a modified copy of equal length. */
  readonly tiff: Uint8Array;
  readonly removed: readonly RemovedMetadata[];
  readonly orientation: Orientation | undefined;
}

interface Entry {
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  /** Offset of the 4-byte value field. */
  readonly field: number;
}

interface Directory {
  readonly offset: number;
  readonly entries: readonly Entry[];
  /** Offset of the next-directory link; may lie past the block for lenient directories. */
  readonly next: number;
}

interface TiffReader {
  u16(at: number): number;
  u32(at: number): number;
}

/** Remaining work of one block (`MAX_EXIF_WORK`); `take` fails once it is spent. */
interface Budget {
  left: number;
}

function take(budget: Budget, amount: number): boolean {
  budget.left -= amount;
  return budget.left >= 0;
}

/**
 * Cleans one TIFF block. Returns `undefined` if the header, IFD0, the GPS directory or
 * IFD1 cannot be walked, or if the walk goes over `MAX_EXIF_WORK`; the caller then
 * removes the whole block. Never throws. A directory linked several times is walked once.
 *
 * Idempotent by construction: the header and the rewritten IFD0 are written after all
 * zeroing, and the cleaned IFD0 has neither a GPS link nor a next directory.
 */
export function cleanExif(input: Uint8Array): ExifCleaning | undefined {
  const reader = tiffReader(input);
  if (reader === undefined || reader.u16(2) !== 42) return undefined;
  const ifd0 = readDirectory(input, reader, reader.u32(4), true);
  if (ifd0 === undefined) return undefined;

  const orientation = readOrientation(ifd0, reader);
  const gpsEntries = ifd0.entries.filter((e) => e.tag === TAG_GPS_IFD);
  const ifd1Offset = reader.u32(ifd0.next);
  if (gpsEntries.length === 0 && ifd1Offset === 0) return { tiff: input, removed: [], orientation };

  const budget: Budget = { left: MAX_EXIF_WORK };
  const zero: [number, number][] = [];
  const removed: RemovedMetadata[] = [];
  const gpsOffsets = new Set(gpsEntries.map((entry) => reader.u32(entry.field)));
  for (const offset of gpsOffsets) {
    const gps = readDirectory(input, reader, offset, false, budget);
    if (gps === undefined) return undefined;
    addDirectoryRanges(zero, gps, reader);
  }
  if (gpsEntries.length > 0) removed.push("exif-gps");
  if (ifd1Offset !== 0) {
    const ifd1 = readDirectory(input, reader, ifd1Offset, false, budget);
    if (ifd1 === undefined || !addThumbnailRanges(zero, input, ifd1, reader, budget)) {
      return undefined;
    }
    addDirectoryRanges(zero, ifd1, reader);
    removed.push("exif-thumbnail");
  }

  const tiff = input.slice();
  zeroRanges(tiff, zero);
  tiff.set(input.subarray(0, HEADER_SIZE), 0);
  rewriteIfd0(input, tiff, ifd0);
  return { tiff, removed, orientation };
}

/** Zeroes the ranges clamped to the block; overlaps are merged, so each byte is written once. */
function zeroRanges(tiff: Uint8Array, ranges: [number, number][]): void {
  const clamped = ranges
    .map(([start, length]): [number, number] => [
      Math.max(0, start),
      Math.min(tiff.length, start + length),
    ])
    .filter(([start, end]) => start < end)
    .sort((a, b) => a[0] - b[0]);
  let filled = 0;
  for (const [start, end] of clamped) {
    if (end <= filled) continue;
    tiff.fill(0, Math.max(start, filled), end);
    filled = end;
  }
}

function tiffReader(bytes: Uint8Array): TiffReader | undefined {
  if (bytes.length < HEADER_SIZE) return undefined;
  if (bytes[0] === 0x49 && bytes[1] === 0x49) {
    return { u16: (at) => u16le(bytes, at), u32: (at) => u32le(bytes, at) };
  }
  if (bytes[0] === 0x4d && bytes[1] === 0x4d) {
    return { u16: (at) => u16be(bytes, at), u32: (at) => u32be(bytes, at) };
  }
  return undefined;
}

/**
 * IFD0 must hold its next-directory link (`strict`). GPS and IFD1 directories are
 * accepted without it: the link is only zeroed, clamped to the block. A directory read
 * with a `budget` costs one plus its entry count.
 */
function readDirectory(
  bytes: Uint8Array,
  reader: TiffReader,
  offset: number,
  strict: boolean,
  budget?: Budget,
): Directory | undefined {
  if (offset < HEADER_SIZE || offset + 2 > bytes.length) return undefined;
  const count = reader.u16(offset);
  const next = offset + 2 + count * ENTRY_SIZE;
  if (next + (strict ? 4 : 0) > bytes.length) return undefined;
  if (budget !== undefined && !take(budget, 1 + count)) return undefined;
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    const at = offset + 2 + i * ENTRY_SIZE;
    entries.push({
      tag: reader.u16(at),
      type: reader.u16(at + 2),
      count: reader.u32(at + 4),
      field: at + 8,
    });
  }
  return { offset, entries, next };
}

function readOrientation(ifd0: Directory, reader: TiffReader): Orientation | undefined {
  const entry = ifd0.entries.find((e) => e.tag === TAG_ORIENTATION);
  if (entry === undefined || entry.type !== TYPE_SHORT || entry.count !== 1) return undefined;
  const value = reader.u16(entry.field);
  return value >= 2 && value <= 8 ? (value as Orientation) : undefined;
}

// Ranges are appended in loops, not spread: a directory or a strip list can hold more
// values than a call accepts arguments.

/** The directory itself and every value stored outside its entries. */
function addDirectoryRanges(out: [number, number][], dir: Directory, reader: TiffReader): void {
  out.push([dir.offset, dir.next + 4 - dir.offset]);
  for (const entry of dir.entries) {
    const size = (TYPE_SIZES[entry.type] ?? 0) * entry.count;
    if (size > 4) out.push([reader.u32(entry.field), size]);
  }
}

/**
 * Thumbnail data: a JPEG stream (0x0201/0x0202) or uncompressed strips (0x0111/0x0117).
 * False if the values go over the budget.
 */
function addThumbnailRanges(
  out: [number, number][],
  bytes: Uint8Array,
  dir: Directory,
  reader: TiffReader,
  budget: Budget,
): boolean {
  const pairs: [number, number][] = [
    [TAG_THUMBNAIL_OFFSET, TAG_THUMBNAIL_LENGTH],
    [TAG_STRIP_OFFSETS, TAG_STRIP_BYTE_COUNTS],
  ];
  for (const [offsetTag, lengthTag] of pairs) {
    const offsets = readNumbers(bytes, dir, offsetTag, reader, budget);
    const lengths = readNumbers(bytes, dir, lengthTag, reader, budget);
    if (offsets === undefined || lengths === undefined) return false;
    for (let i = 0; i < Math.min(offsets.length, lengths.length); i++) {
      out.push([offsets[i]!, lengths[i]!]);
    }
  }
  return true;
}

/**
 * SHORT or LONG values of a tag; empty if absent, of another type or out of bounds;
 * `undefined` if they go over the budget.
 */
function readNumbers(
  bytes: Uint8Array,
  dir: Directory,
  tag: number,
  reader: TiffReader,
  budget: Budget,
): number[] | undefined {
  const entry = dir.entries.find((e) => e.tag === tag);
  if (entry === undefined || (entry.type !== TYPE_SHORT && entry.type !== TYPE_LONG)) return [];
  const size = entry.type === TYPE_SHORT ? 2 : 4;
  const total = size * entry.count;
  const start = total > 4 ? reader.u32(entry.field) : entry.field;
  if (start + total > bytes.length) return [];
  if (!take(budget, entry.count)) return undefined;
  const values: number[] = [];
  for (let i = 0; i < entry.count; i++) {
    const at = start + i * size;
    values.push(size === 2 ? reader.u16(at) : reader.u32(at));
  }
  return values;
}

/**
 * Writes IFD0 back without its GPS links and with a zero next-directory link; the bytes
 * freed at its end are zeroed. Entries are copied from the original block.
 */
function rewriteIfd0(input: Uint8Array, out: Uint8Array, ifd0: Directory): void {
  const kept = ifd0.entries.filter((e) => e.tag !== TAG_GPS_IFD);
  const littleEndian = input[0] === 0x49;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(ifd0.offset, kept.length, littleEndian);
  let pos = ifd0.offset + 2;
  for (const entry of kept) {
    out.set(input.subarray(entry.field - 8, entry.field + 4), pos);
    pos += ENTRY_SIZE;
  }
  out.fill(0, pos, ifd0.next + 4);
}
