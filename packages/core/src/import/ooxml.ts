/**
 * Pure value helpers shared by the import entry point and the feature importers
 * (re-exported through `contract.ts`): attribute parsing, string cleaning, fills. The
 * OOXML vocabulary comes from `internal/ooxml/vocabulary.ts`. No archive access and no
 * state.
 */
import { NS } from "../internal/ooxml/vocabulary.ts";
import { LIMITS } from "../schema/limits.ts";
import { FONT_NAME_CHAR } from "../schema/primitives.ts";
import { attr, child, elements, is, type XmlNode } from "../internal/xml/index.ts";

export { GRAPHIC_DATA, NS } from "../internal/ooxml/vocabulary.ts";

/** Integer attribute; undefined when absent or not an integer. */
export function intAttr(node: XmlNode | undefined, local: string): number | undefined {
  const raw = node === undefined ? undefined : attr(node, local);
  if (raw === undefined || !/^\s*[+-]?\d{1,20}\s*$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** `xsd:boolean` attribute; undefined when absent or malformed. */
export function boolAttr(node: XmlNode | undefined, local: string): boolean | undefined {
  const raw = node === undefined ? undefined : attr(node, local);
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return undefined;
}

/** First child element in namespace `ns` whose local name is one of `locals`. */
export function firstOf(
  node: XmlNode | undefined,
  ns: string,
  locals: readonly string[],
): XmlNode | undefined {
  if (node === undefined) return undefined;
  return elements(node).find((c) => locals.some((l) => is(c, ns, l)));
}

/** `p:nvSpPr`, `p:nvPicPr`, … : the non-visual properties child of a shape tree node. */
export function nonVisual(node: XmlNode): XmlNode | undefined {
  return elements(node).find(
    (c) => c.name.slice(c.name.indexOf(":") + 1).startsWith("nv") && c.name.endsWith("Pr"),
  );
}

/** `p:cNvPr` of a shape tree node: name, description, click hyperlink. */
export function nonVisualProps(node: XmlNode): XmlNode | undefined {
  const nv = nonVisual(node);
  return nv === undefined ? undefined : child(nv, NS.p, "cNvPr");
}

/** `p:ph` of a shape tree node, if it is a placeholder. */
export function placeholderOf(node: XmlNode): XmlNode | undefined {
  const nv = nonVisual(node);
  const nvPr = nv === undefined ? undefined : child(nv, NS.p, "nvPr");
  return nvPr === undefined ? undefined : child(nvPr, NS.p, "ph");
}

/** Placeholder type with the OOXML default `obj`. */
export function placeholderType(ph: XmlNode): string {
  return attr(ph, "type") ?? "obj";
}

/** Rules of 01-canonical.md "Ограничения" for one string field. */
export interface StringRule {
  readonly max: number;
  /** `\n` and `\t` allowed (`Run.text`, `Slide.notes`). */
  readonly multiline: boolean;
}

export const STRING_RULES = {
  runText: { max: LIMITS.runTextLength, multiline: true },
  notes: { max: LIMITS.notesLength, multiline: true },
  alt: { max: LIMITS.altLength, multiline: false },
} as const satisfies Record<string, StringRule>;

/**
 * Brings a string from the file to the character and length rules (08-security.md,
 * "Правила содержимого"): `\r\n` and `\r` become `\n`; where line breaks are not allowed
 * `\n` and `\t` become a space; other forbidden characters are removed; the result is cut
 * to `max` code units without splitting a surrogate pair. `clamped` tells whether
 * anything other than line-ending normalization changed (`import/value-clamped`).
 */
export function cleanString(value: string, rule: StringRule): { value: string; clamped: boolean } {
  let result = value.replace(/\r\n?/g, "\n");
  const lineEndings = result;
  if (!rule.multiline) result = result.replace(/[\n\t]/g, " ");
  result = removeForbidden(result, rule.multiline);
  if (result.length > rule.max) {
    let end = rule.max;
    const last = result.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    result = result.slice(0, end);
  }
  return { value: result, clamped: result !== lineEndings };
}

function removeForbidden(value: string, multiline: boolean): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    const allowedControl = multiline && (ch === "\n" || ch === "\t");
    const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    const surrogate = code >= 0xd800 && code <= 0xdfff;
    if ((control && !allowedControl) || surrogate || code === 0xfffe || code === 0xffff) continue;
    out += ch;
  }
  return out;
}

/** Font name cleaned to the schema; empty after cleaning gives Arial (05-import.md, "Шрифты"). */
export function cleanFontName(name: string): { value: string; degraded: boolean } {
  let cleaned = [...name].filter((ch) => FONT_NAME_CHAR.test(ch)).join("");
  cleaned = [...cleaned].slice(0, LIMITS.fontNameLength).join("");
  if (cleaned.length === 0) cleaned = "Arial";
  return { value: cleaned, degraded: cleaned !== name };
}

/** Clamps `value` into `[min, max]`; `clamped` when it moved. */
export function clamp(
  value: number,
  min: number,
  max: number,
): { value: number; clamped: boolean } {
  const result = Math.min(max, Math.max(min, value));
  return { value: result, clamped: result !== value };
}

/** A color resolved to `#RRGGBB` and an opacity in [0, 1]. */
export interface ColorValue {
  color: string;
  opacity: number;
}

/** Fill element of DrawingML, simplified (shape.md, "Импорт"; 05-import.md, "Фон"). */
export type FillChoice =
  | { readonly kind: "none" }
  | { readonly kind: "solid"; readonly color: ColorValue | undefined }
  | { readonly kind: "gradient"; readonly color: ColorValue | undefined }
  | { readonly kind: "pattern"; readonly color: ColorValue | undefined }
  | { readonly kind: "picture"; readonly node: XmlNode }
  | { readonly kind: "group" };

const FILL_ELEMENTS = ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];

/** First fill element (`a:noFill`, `a:solidFill`, …) among the children of `parent`. */
export function fillElement(parent: XmlNode | undefined): XmlNode | undefined {
  return firstOf(parent, NS.a, FILL_ELEMENTS);
}

/**
 * Reads a fill element. A gradient gives its first stop by position, a pattern its
 * foreground color; reporting the simplification is the caller's.
 */
export function readFill(
  fill: XmlNode,
  resolve: (parent: XmlNode) => ColorValue | undefined,
): FillChoice {
  if (is(fill, NS.a, "solidFill")) return { kind: "solid", color: resolve(fill) };
  if (is(fill, NS.a, "gradFill")) {
    const list = child(fill, NS.a, "gsLst");
    const stops = list === undefined ? [] : elements(list).filter((s) => is(s, NS.a, "gs"));
    const first = stops.reduce<XmlNode | undefined>(
      (best, stop) =>
        best === undefined || (intAttr(stop, "pos") ?? 0) < (intAttr(best, "pos") ?? 0)
          ? stop
          : best,
      undefined,
    );
    return { kind: "gradient", color: first === undefined ? undefined : resolve(first) };
  }
  if (is(fill, NS.a, "pattFill")) {
    const fg = child(fill, NS.a, "fgClr");
    return { kind: "pattern", color: fg === undefined ? undefined : resolve(fg) };
  }
  if (is(fill, NS.a, "blipFill")) return { kind: "picture", node: fill };
  if (is(fill, NS.a, "grpFill")) return { kind: "group" };
  return { kind: "none" };
}

/**
 * Whether a shape tree node carries text: its `p:txBody` has at least one run, field or
 * line break. An empty body (paragraphs with only `a:endParaRPr`) is no text.
 */
export function hasText(node: XmlNode): boolean {
  const body = child(node, NS.p, "txBody");
  if (body === undefined) return false;
  return elements(body).some(
    (p) =>
      is(p, NS.a, "p") &&
      elements(p).some((c) => is(c, NS.a, "r") || is(c, NS.a, "fld") || is(c, NS.a, "br")),
  );
}

/** Geometry of a shape: preset name (`rect` when none is given) or a custom path. */
export interface ShapeGeometry {
  /** `a:prstGeom/@prst`; undefined for `a:custGeom`. */
  readonly preset: string | undefined;
  /** `a:avLst` holds adjustment values. */
  readonly adjusted: boolean;
}

export function geometryOf(spPr: XmlNode | undefined): ShapeGeometry {
  const preset = spPr === undefined ? undefined : child(spPr, NS.a, "prstGeom");
  if (preset !== undefined) {
    const avLst = child(preset, NS.a, "avLst");
    return {
      preset: attr(preset, "prst") ?? "rect",
      adjusted: avLst !== undefined && elements(avLst).length > 0,
    };
  }
  const custom = spPr === undefined ? undefined : child(spPr, NS.a, "custGeom");
  return { preset: custom === undefined ? "rect" : undefined, adjusted: false };
}
