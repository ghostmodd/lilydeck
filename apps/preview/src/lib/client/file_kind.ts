import type { FileKind } from "./worker/protocol.ts";

/**
 * Detects the kind of an opened file by its content, not its name (12-preview-app.md):
 * text starting with `{` is a deck JSON. Anything else goes to the pptx importer, whose
 * diagnostics explain what is wrong.
 */
export function detectFileKind(bytes: Uint8Array): FileKind {
  return startsWithBrace(bytes) ? "json" : "pptx";
}

function startsWithBrace(bytes: Uint8Array): boolean {
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[i] ?? 0)) i++;
  return bytes[i] === 0x7b;
}
