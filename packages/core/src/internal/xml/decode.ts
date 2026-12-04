// Strict decoding of XML bytes (08-security "Правила XML"): UTF-8 with or without BOM,
// UTF-16 only with a byte order mark. Invalid sequences are errors, never replaced.

export type XmlEncoding = "utf-8" | "utf-16le" | "utf-16be";

export function detectEncoding(bytes: Uint8Array): XmlEncoding {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  return "utf-8";
}

/** Decoded text without the BOM, or `undefined` for an invalid byte sequence. */
export function decodeXml(bytes: Uint8Array, encoding: XmlEncoding): string | undefined {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

const ENCODING_DECL = /\bencoding\s*=\s*["']([^"']*)["']/;

/** Whether the `encoding` pseudo-attribute of the XML declaration agrees with the detected encoding. */
export function declarationAgrees(declarationBody: string, encoding: XmlEncoding): boolean {
  const declared = ENCODING_DECL.exec(declarationBody)?.[1]?.toLowerCase();
  if (declared === undefined) return true;
  return encoding === "utf-8"
    ? declared === "utf-8"
    : declared === "utf-16" || declared === encoding;
}
