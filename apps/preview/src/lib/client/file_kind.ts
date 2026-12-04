import type { FileKind } from "./worker/protocol.ts";

const ZIP_LOCAL_HEADER = 0x04034b50;
const ZIP_END_OF_DIRECTORY = 0x06054b50;
const ZIP_DIRECTORY_ENTRY = 0x02014b50;
const END_RECORD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const MAX_NAMES = 4096;

/**
 * Detects the kind of an opened file by its content, not its name (12-preview-app.md).
 * A zip archive with `[Content_Types].xml` is a pptx, a zip with `deck.json` and no
 * content types is a `.lilideck` bundle, text starting with `{` is a deck JSON.
 * Anything else goes to the pptx importer, whose diagnostics explain what is wrong.
 *
 * This is a sniff, not a second zip reader: it only lists entry names (at most
 * `MAX_NAMES`) to pick an entry point and trusts nothing else. The chosen core function
 * then opens the archive with its own protective zip layer and reports any damage. The
 * core has no public sniffing API, and the app uses only the public entry points.
 */
export function detectFileKind(bytes: Uint8Array): FileKind {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 4 && view.getUint32(0, true) === ZIP_LOCAL_HEADER) {
    const names = zipEntryNames(bytes, view);
    return names.has("deck.json") && !names.has("[Content_Types].xml") ? "bundle" : "pptx";
  }
  return startsWithBrace(bytes) ? "json" : "pptx";
}

function startsWithBrace(bytes: Uint8Array): boolean {
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[i] ?? 0)) i++;
  return bytes[i] === 0x7b;
}

/** Entry names from the central directory; empty when the archive cannot be read. */
function zipEntryNames(bytes: Uint8Array, view: DataView): Set<string> {
  const names = new Set<string>();
  const end = findEndRecord(view);
  if (end === undefined) return names;
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  for (let n = 0; n < Math.min(count, MAX_NAMES); n++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== ZIP_DIRECTORY_ENTRY) break;
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameEnd = offset + 46 + nameLength;
    if (nameEnd > bytes.length) break;
    names.add(decoder.decode(bytes.subarray(offset + 46, nameEnd)));
    offset = nameEnd + extraLength + commentLength;
  }
  return names;
}

function findEndRecord(view: DataView): number | undefined {
  const last = view.byteLength - END_RECORD_SIZE;
  const first = Math.max(0, last - MAX_COMMENT);
  for (let i = last; i >= first; i--) {
    if (view.getUint32(i, true) === ZIP_END_OF_DIRECTORY) return i;
  }
  return undefined;
}
