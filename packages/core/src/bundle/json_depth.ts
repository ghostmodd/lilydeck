const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN = new Set([0x5b, 0x7b]);
const CLOSE = new Set([0x5d, 0x7d]);

/**
 * True if the bracket nesting of JSON text exceeds `max` (08-security.md, "Правила
 * JSON-входа"). One linear pass over the UTF-8 bytes counts `[` and `{` outside strings;
 * no recursion, so a nesting bomb is rejected before it reaches `JSON.parse`. Quotes and
 * brackets are ASCII and never occur inside a multi-byte UTF-8 sequence.
 */
export function exceedsJsonDepth(bytes: Uint8Array, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i]!;
    if (inString) {
      if (c === BACKSLASH) i++;
      else if (c === QUOTE) inString = false;
    } else if (c === QUOTE) {
      inString = true;
    } else if (OPEN.has(c)) {
      if (++depth > max) return true;
    } else if (CLOSE.has(c)) {
      depth--;
    }
  }
  return false;
}
