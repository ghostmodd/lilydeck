// JPEG walker (02-assets.md, "Ворота" and "Чистка"): segments and scans up to EOI.
import { ascii, concatBytes, hasPrefix, u16be } from "../bytes.ts";
import { cleanExif } from "../exif.ts";
import {
  corrupt,
  MAX_BLOCKS,
  removedList,
  type CleanedImage,
  type ImageFormat,
  type Orientation,
  type WalkResult,
} from "../format.ts";

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP13 = 0xed;

const SIGNATURE = Uint8Array.of(0xff, 0xd8, 0xff);
const EXIF_HEADER = ascii("Exif\0");
const EXIF_HEADER_LENGTH = 6;
const XMP_HEADER = ascii("http://ns.adobe.com/xap/1.0/\0");
const XMP_EXTENDED_HEADER = ascii("http://ns.adobe.com/xmp/extension/\0");
const MPF_HEADER = ascii("MPF\0");

interface Segment {
  readonly marker: number;
  /** First byte of the segment, including fill bytes before the marker. */
  readonly start: number;
  /** First byte after the length field. */
  readonly payload: number;
  /** End of the segment, including the entropy-coded data after SOS. */
  readonly end: number;
}

/** Start-of-frame markers C0–CF, except DHT (C4), JPG (C8) and DAC (CC). */
function isSof(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/** Markers without a length field besides SOI and EOI: TEM and RST0–RST7. */
function isStandalone(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

export const JPEG_FORMAT: ImageFormat = {
  type: "image/jpeg",
  extension: "jpg",
  matches: (bytes) => hasPrefix(bytes, SIGNATURE),
  walk: walkJpeg,
};

function walkJpeg(bytes: Uint8Array): WalkResult {
  const segments: Segment[] = [];
  let size: { width: number; height: number } | undefined;
  let scans = 0;
  let eoi: number;
  let pos = 2;
  for (;;) {
    if (pos >= bytes.length) return corrupt("missing EOI marker");
    if (bytes[pos] !== 0xff) return corrupt(`expected a marker at byte ${pos}`);
    const start = pos;
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) return corrupt("missing EOI marker");
    const marker = bytes[pos]!;
    pos++;
    if (marker === EOI) {
      eoi = start;
      break;
    }
    if (segments.length >= MAX_BLOCKS) return corrupt(`more than ${MAX_BLOCKS} segments`);
    if (marker === 0x00 || marker === SOI) return corrupt(`unexpected marker at byte ${pos - 1}`);
    if (isStandalone(marker)) {
      segments.push({ marker, start, payload: pos, end: pos });
      continue;
    }
    if (pos + 2 > bytes.length) return corrupt("segment length past the end of the file");
    const length = u16be(bytes, pos);
    let end = pos + length;
    if (length < 2 || end > bytes.length) return corrupt(`segment at byte ${start} is truncated`);
    if (isSof(marker) && size === undefined) {
      if (length < 8) return corrupt("SOF segment is too short");
      size = { height: u16be(bytes, pos + 3), width: u16be(bytes, pos + 5) };
      if (size.width === 0 || size.height === 0) return corrupt("SOF declares a zero dimension");
    }
    if (marker === SOS) {
      if (size === undefined) return corrupt("scan before the frame header");
      const scanEnd = entropyEnd(bytes, end);
      if (scanEnd === undefined) return corrupt("scan data is truncated");
      end = scanEnd;
      scans++;
    }
    segments.push({ marker, start, payload: pos + 2, end });
    pos = end;
  }
  if (size === undefined) return corrupt("missing SOF segment");
  if (scans === 0) return corrupt("missing SOS segment");
  const tail = { eoi, end: pos };
  return {
    ok: true,
    image: {
      ...size,
      canvas: size,
      clean: () => cleanJpeg(bytes, segments, tail),
    },
  };
}

/** End of entropy-coded data: the next marker other than a stuffed zero or RSTn. */
function entropyEnd(bytes: Uint8Array, from: number): number | undefined {
  for (let i = from; i + 1 < bytes.length; i++) {
    if (bytes[i] !== 0xff) continue;
    const next = bytes[i + 1]!;
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
      i++;
      continue;
    }
    if (next !== 0xff) return i;
  }
  return undefined;
}

/** `tail.eoi` is where the EOI marker (with its fill bytes) starts, `tail.end` where the image ends. */
function cleanJpeg(
  bytes: Uint8Array,
  segments: readonly Segment[],
  tail: { eoi: number; end: number },
): CleanedImage {
  const removed = removedList();
  let orientation: Orientation | undefined;
  let exifSeen = false;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let changed = false;
  for (const segment of segments) {
    const whole = bytes.subarray(segment.start, segment.end);
    const payload = bytes.subarray(segment.payload, segment.end);
    const drop = droppedAs(segment.marker, payload);
    if (drop !== undefined) {
      removed.add(drop);
      changed = true;
      continue;
    }
    if (segment.marker === APP1 && hasPrefix(payload, EXIF_HEADER)) {
      const cleaned = cleanExif(payload.subarray(EXIF_HEADER_LENGTH));
      if (cleaned === undefined) {
        removed.add("exif");
        changed = true;
        continue;
      }
      if (!exifSeen) orientation = cleaned.orientation;
      exifSeen = true;
      cleaned.removed.forEach(removed.add);
      if (cleaned.removed.length > 0) {
        const header = whole.subarray(0, whole.length - cleaned.tiff.length);
        parts.push(header, cleaned.tiff);
        changed = true;
        continue;
      }
    }
    parts.push(whole);
  }
  parts.push(bytes.subarray(tail.eoi, tail.end));
  if (tail.end < bytes.length) {
    removed.add("trailing-data");
    changed = true;
  }
  const out = changed ? concatBytes(parts) : bytes.slice();
  return { bytes: out, removed: removed.items, orientation };
}

function droppedAs(marker: number, payload: Uint8Array) {
  if (marker === APP1 && hasPrefix(payload, XMP_HEADER)) return "xmp" as const;
  if (marker === APP1 && hasPrefix(payload, XMP_EXTENDED_HEADER)) return "xmp-extended" as const;
  if (marker === APP13) return "photoshop" as const;
  if (marker === APP2 && hasPrefix(payload, MPF_HEADER)) return "mpf" as const;
  return undefined;
}
