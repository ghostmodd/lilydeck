// PNG walker (02-assets.md, "Ворота" and "Чистка"): chunks up to IEND.
import { crc32 } from "../../internal/crc32.ts";
import { ascii, concatBytes, hasPrefix, u32be } from "../bytes.ts";
import { cleanExif } from "../exif.ts";
import {
  corrupt,
  MAX_BLOCKS,
  removedList,
  type CleanedImage,
  type ImageFormat,
  type Orientation,
  type RemovedMetadata,
  type WalkResult,
} from "../format.ts";

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const MAX_CHUNK_LENGTH = 0x7fffffff;
const IHDR_LENGTH = 13;
/** Keyword under which XMP lives in a text chunk, compared case-insensitively. */
const XMP_KEYWORD = "xml:com.adobe.xmp";
/** Pre-standard EXIF chunks (before `eXIf`, PNG 1.5): plain and zlib-compressed (N5). */
const LEGACY_EXIF_CHUNKS: ReadonlySet<string> = new Set(["exIf", "zxIf"]);
/** Some writers keep the JPEG APP1 header inside eXIf; it is skipped, not removed. */
const EXIF_HEADER = ascii("Exif\0\0");
/** Text chunks; their data starts with a keyword of 1–79 Latin-1 characters and a NUL. */
const TEXT_CHUNKS: ReadonlySet<string> = new Set(["tEXt", "zTXt", "iTXt"]);
const MAX_KEYWORD_LENGTH = 79;
/**
 * ImageMagick keeps EXIF, XMP and Photoshop blocks as hex in text chunks with the keyword
 * `Raw profile type <name>` (S-L4). They cannot be cleaned in place, so they are removed
 * whole, like the blocks they copy; other profiles (`icc`, `icm`) stay. Whitespace around
 * the keyword and around the name is ignored (N5).
 */
const RAW_PROFILE_PREFIX = "raw profile type";
const RAW_PROFILES: ReadonlyMap<string, RemovedMetadata> = new Map([
  ["exif", "exif"],
  ["app1", "exif"],
  ["xmp", "xmp"],
  ["iptc", "photoshop"],
  ["8bim", "photoshop"],
]);

interface Chunk {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

export const PNG_FORMAT: ImageFormat = {
  type: "image/png",
  extension: "png",
  matches: (bytes) => hasPrefix(bytes, SIGNATURE),
  walk: walkPng,
};

function walkPng(bytes: Uint8Array): WalkResult {
  const chunks: Chunk[] = [];
  let size: { width: number; height: number } | undefined;
  let hasData = false;
  let pos = SIGNATURE.length;
  for (;;) {
    if (pos + 8 > bytes.length) return corrupt("missing IEND chunk");
    if (chunks.length >= MAX_BLOCKS) return corrupt(`more than ${MAX_BLOCKS} chunks`);
    const length = u32be(bytes, pos);
    if (length > MAX_CHUNK_LENGTH) return corrupt(`chunk at byte ${pos} has an invalid length`);
    const type = chunkType(bytes, pos + 4);
    if (type === undefined) return corrupt(`chunk at byte ${pos} has an invalid type`);
    const end = pos + 12 + length;
    if (end > bytes.length) return corrupt(`chunk ${type} at byte ${pos} is truncated`);
    if (size === undefined) {
      if (type !== "IHDR" || length !== IHDR_LENGTH) return corrupt("first chunk is not IHDR");
      size = { width: u32be(bytes, pos + 8), height: u32be(bytes, pos + 12) };
      if (size.width === 0 || size.height === 0) return corrupt("IHDR declares a zero dimension");
    } else if (type === "IHDR") {
      return corrupt("second IHDR chunk");
    }
    if (type === "IDAT") hasData = true;
    chunks.push({ type, start: pos, end });
    pos = end;
    if (type === "IEND") break;
  }
  if (!hasData) return corrupt("missing IDAT chunk");
  const imageEnd = pos;
  return {
    ok: true,
    image: { ...size, canvas: size, clean: () => cleanPng(bytes, chunks, imageEnd) },
  };
}

/** Four ASCII letters, or undefined. */
function chunkType(bytes: Uint8Array, at: number): string | undefined {
  let type = "";
  for (let i = at; i < at + 4; i++) {
    const c = bytes[i]!;
    if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a))) return undefined;
    type += String.fromCharCode(c);
  }
  return type;
}

function cleanPng(bytes: Uint8Array, chunks: readonly Chunk[], imageEnd: number): CleanedImage {
  const removed = removedList();
  let orientation: Orientation | undefined;
  let exifSeen = false;
  let changed = imageEnd < bytes.length;
  if (changed) removed.add("trailing-data");
  const parts: Uint8Array[] = [bytes.subarray(0, SIGNATURE.length)];
  for (const chunk of chunks) {
    const whole = bytes.subarray(chunk.start, chunk.end);
    const data = whole.subarray(8, whole.length - 4);
    const dropped = droppedMetadata(chunk.type, data);
    if (dropped !== undefined) {
      removed.add(dropped);
      changed = true;
      continue;
    }
    if (chunk.type === "eXIf") {
      const skip = hasPrefix(data, EXIF_HEADER) ? EXIF_HEADER.length : 0;
      const cleaned = cleanExif(data.subarray(skip));
      if (cleaned === undefined) {
        removed.add("exif");
        changed = true;
        continue;
      }
      if (!exifSeen) orientation = cleaned.orientation;
      exifSeen = true;
      cleaned.removed.forEach(removed.add);
      if (cleaned.removed.length > 0) {
        parts.push(rewriteChunk(whole, skip, cleaned.tiff));
        changed = true;
        continue;
      }
    }
    parts.push(whole);
  }
  const out = changed ? concatBytes(parts) : bytes.slice();
  return { bytes: out, removed: removed.items, orientation };
}

/**
 * What a chunk removed whole copies: XMP or a raw profile in a text chunk (any of the three
 * kinds), or a pre-standard EXIF chunk; otherwise undefined.
 */
function droppedMetadata(type: string, data: Uint8Array): RemovedMetadata | undefined {
  if (LEGACY_EXIF_CHUNKS.has(type)) return "exif";
  if (!TEXT_CHUNKS.has(type)) return undefined;
  const end = data.subarray(0, MAX_KEYWORD_LENGTH + 1).indexOf(0);
  if (end < 0) return undefined;
  let raw = "";
  for (const byte of data.subarray(0, end)) raw += String.fromCharCode(byte);
  const keyword = raw.trim().toLowerCase();
  if (keyword === XMP_KEYWORD) return "xmp";
  if (!keyword.startsWith(RAW_PROFILE_PREFIX)) return undefined;
  return RAW_PROFILES.get(keyword.slice(RAW_PROFILE_PREFIX.length).trim());
}

/** The same chunk with its data from `skip` replaced by `tail` (equal length) and a new CRC. */
function rewriteChunk(whole: Uint8Array, skip: number, tail: Uint8Array): Uint8Array {
  const out = whole.slice();
  out.set(tail, 8 + skip);
  const crc = crc32(out.subarray(4, out.length - 4));
  new DataView(out.buffer).setUint32(out.length - 4, crc);
  return out;
}
