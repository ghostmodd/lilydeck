/** One reference token of a JSON Pointer path. */
export type PointerSegment = string | number;

/** Escapes one reference token per RFC 6901: `~` → `~0`, `/` → `~1`. */
export function escapePointerSegment(segment: PointerSegment): string {
  return String(segment).replaceAll("~", "~0").replaceAll("/", "~1");
}

/** Builds a JSON Pointer from segments: `pointer("slides", 2, "id")` → `/slides/2/id`. The root is `""`. */
export function pointer(...segments: readonly PointerSegment[]): string {
  return segments.map((s) => `/${escapePointerSegment(s)}`).join("");
}

/**
 * Reference tokens of a JSON Pointer per RFC 6901: `/rows/0/a~1b` → `["rows", "0", "a/b"]`.
 * Undefined when the value does not start with `/` or `~` is followed by neither 0 nor 1.
 */
export function parsePointer(value: string): string[] | undefined {
  if (!value.startsWith("/") || /~(?![01])/.test(value)) return undefined;
  return value
    .slice(1)
    .split("/")
    .map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));
}

/** Appends segments to an existing JSON Pointer. */
export function appendPointer(base: string, ...segments: readonly PointerSegment[]): string {
  return base + pointer(...segments);
}
