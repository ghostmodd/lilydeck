// GIF walker (02-assets.md, "Ворота" and "Чистка"): blocks up to the trailer byte.
import { ascii, concatBytes, hasPrefix, u16le } from "../bytes.ts";
import {
  corrupt,
  MAX_BLOCKS,
  removedList,
  type CleanedImage,
  type ImageFormat,
  type WalkResult,
} from "../format.ts";

const GIF87A = ascii("GIF87a");
const GIF89A = ascii("GIF89a");
const HEADER_LENGTH = 13;
const IMAGE_DESCRIPTOR = 0x2c;
const EXTENSION = 0x21;
const TRAILER = 0x3b;
const APPLICATION_LABEL = 0xff;
/** First sub-block of the XMP application extension: size 11, identifier and auth code. */
const XMP_APPLICATION = Uint8Array.of(11, ...ascii("XMP DataXMP"));

interface Block {
  readonly start: number;
  readonly end: number;
  readonly xmp: boolean;
}

export const GIF_FORMAT: ImageFormat = {
  type: "image/gif",
  extension: "gif",
  matches: (bytes) => hasPrefix(bytes, GIF87A) || hasPrefix(bytes, GIF89A),
  walk: walkGif,
};

function walkGif(bytes: Uint8Array): WalkResult {
  if (bytes.length < HEADER_LENGTH) return corrupt("logical screen descriptor is truncated");
  const width = u16le(bytes, 6);
  const height = u16le(bytes, 8);
  if (width === 0 || height === 0) return corrupt("logical screen has a zero dimension");
  const canvas = { width, height };
  const blocks: Block[] = [];
  let frames = 0;
  let pos = HEADER_LENGTH + colorTableLength(bytes[10]!);
  for (;;) {
    if (pos >= bytes.length) return corrupt("missing trailer");
    const start = pos;
    const introducer = bytes[pos]!;
    if (introducer === TRAILER) {
      pos++;
      break;
    }
    if (blocks.length >= MAX_BLOCKS) return corrupt(`more than ${MAX_BLOCKS} blocks`);
    if (introducer === IMAGE_DESCRIPTOR) {
      if (pos + 10 > bytes.length) return corrupt(`image descriptor at byte ${pos} is truncated`);
      canvas.width = Math.max(canvas.width, u16le(bytes, pos + 1) + u16le(bytes, pos + 5));
      canvas.height = Math.max(canvas.height, u16le(bytes, pos + 3) + u16le(bytes, pos + 7));
      // Local color table, then the LZW minimum code size byte.
      pos += 10 + colorTableLength(bytes[pos + 9]!) + 1;
      frames++;
    } else if (introducer === EXTENSION) {
      pos += 2;
    } else {
      return corrupt(`unknown block 0x${introducer.toString(16)} at byte ${pos}`);
    }
    const end = skipSubBlocks(bytes, pos);
    if (end === undefined) return corrupt(`block at byte ${start} is truncated`);
    const xmp =
      introducer === EXTENSION &&
      bytes[start + 1] === APPLICATION_LABEL &&
      hasPrefix(bytes, XMP_APPLICATION, start + 2);
    blocks.push({ start, end, xmp });
    pos = end;
  }
  if (frames === 0) return corrupt("no image");
  const imageEnd = pos;
  return {
    ok: true,
    image: { width, height, canvas, clean: () => cleanGif(bytes, blocks, imageEnd) },
  };
}

/** Length of a global or local color table from the packed fields byte. */
function colorTableLength(packed: number): number {
  return packed & 0x80 ? 3 * (1 << ((packed & 0x07) + 1)) : 0;
}

/** Position after the zero-length terminator of a sub-block sequence, or undefined. */
function skipSubBlocks(bytes: Uint8Array, from: number): number | undefined {
  let pos = from;
  for (;;) {
    if (pos >= bytes.length) return undefined;
    const size = bytes[pos]!;
    pos += 1;
    if (size === 0) return pos;
    pos += size;
  }
}

function cleanGif(bytes: Uint8Array, blocks: readonly Block[], imageEnd: number): CleanedImage {
  const removed = removedList();
  if (blocks.some((b) => b.xmp)) removed.add("xmp");
  if (imageEnd < bytes.length) removed.add("trailing-data");
  if (removed.items.length === 0)
    return { bytes: bytes.slice(), removed: [], orientation: undefined };
  const first = blocks[0]?.start ?? imageEnd - 1;
  const parts = [bytes.subarray(0, first)];
  for (const block of blocks) {
    if (!block.xmp) parts.push(bytes.subarray(block.start, block.end));
  }
  parts.push(bytes.subarray(imageEnd - 1, imageEnd));
  return { bytes: concatBytes(parts), removed: removed.items, orientation: undefined };
}
