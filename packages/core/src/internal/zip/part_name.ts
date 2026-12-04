// Part name rules (08-security "Правила имён частей") and OPC-style lookup keys.

const MAX_NAME_CHARS = 255;

// C0 controls, DEL, C1 controls, and the characters `: * ? " < > |` and backslash.
// eslint-disable-next-line no-control-regex -- control characters are exactly what is matched
const FORBIDDEN_CHAR = /[\u0000-\u001f\u007f-\u009f:*?"<>|\\]/;
// Percent-encoded `/` or `\` would smuggle extra segments past the segment checks.
const ENCODED_SEPARATOR = /%(?:2f|5c)/i;
const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/** Why a part name is unsafe; `undefined` if it is safe. Applies to raw zip names and resolved targets. */
export function partNameProblem(name: string): string | undefined {
  if (name.length === 0) return "empty name";
  if ([...name].length > MAX_NAME_CHARS) return "name longer than 255 characters";
  if (name.startsWith("/")) return "absolute name";
  if (FORBIDDEN_CHAR.test(name)) return "forbidden character";
  for (const segment of name.split("/")) {
    if (segment === "") return "empty segment";
    if (segment === "." || segment === "..") return "dot segment";
  }
  if (ENCODED_SEPARATOR.test(name)) return "percent-encoded separator";
  const decoded = percentDecode(name);
  if (decoded === undefined) return "malformed percent-encoding";
  if (decoded !== name) return partNameProblem(decoded);
  return undefined;
}

/**
 * Lookup key of a part name: percent-decoded and lower-cased, so that names differing
 * only by case or by percent-encoding address the same part (OPC part name equivalence).
 * Only meaningful for names that passed `partNameProblem`.
 */
export function partKey(name: string): string {
  return (percentDecode(name) ?? name).toLowerCase();
}

/**
 * Resolves a relationship target against the part that owns the relationship.
 * `source` is the source part name, or `""` for package-level relationships (`_rels/.rels`).
 * Returns the resolved part name, or `undefined` if the target is external, escapes the
 * package root, or the result fails the part name rules.
 */
export function resolvePartName(source: string, target: string): string | undefined {
  if (target.length === 0 || target.includes("#") || target.includes("?")) return undefined;
  if (URI_SCHEME.test(target)) return undefined;
  const absolute = target.startsWith("/");
  const segments = absolute ? [] : source.split("/").slice(0, -1);
  for (const segment of (absolute ? target.slice(1) : target).split("/")) {
    if (segment === "") return undefined;
    if (segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return undefined;
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  const resolved = segments.join("/");
  return partNameProblem(resolved) === undefined ? resolved : undefined;
}

/** Relationship part of a part: `ppt/slides/slide1.xml` → `ppt/slides/_rels/slide1.xml.rels`; `""` → `_rels/.rels`. */
export function relsPartName(source: string): string {
  const slash = source.lastIndexOf("/");
  return `${source.slice(0, slash + 1)}_rels/${source.slice(slash + 1)}.rels`;
}

function percentDecode(value: string): string | undefined {
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}
