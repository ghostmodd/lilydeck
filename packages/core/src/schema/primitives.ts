import { z } from "zod";
import { LIMITS, PRECISION, PRECISION_TOLERANCE } from "./limits.ts";
import { annotate } from "./meta.ts";

/** True when `value` is a multiple of `step` up to floating point error. */
export function isMultipleOf(value: number, step: number): boolean {
  const scaled = value / step;
  return Math.abs(scaled - Math.round(scaled)) <= PRECISION_TOLERANCE;
}

/** Nearest multiple of `step`, without floating point noise and without `-0`. */
export function roundToStep(value: number, step: number): number {
  const scale = Math.round(1 / step);
  const rounded = Math.round(value * scale) / scale;
  return rounded === 0 ? 0 : rounded;
}

interface NumberRange {
  min?: number;
  minExclusive?: number;
  max?: number;
  maxExclusive?: number;
}

/** Finite number in a range and a multiple of `precision`. */
export function decimal(precision: number, range: NumberRange) {
  let schema = z.number();
  if (range.min !== undefined) schema = schema.min(range.min);
  if (range.minExclusive !== undefined) schema = schema.gt(range.minExclusive);
  if (range.max !== undefined) schema = schema.max(range.max);
  if (range.maxExclusive !== undefined) schema = schema.lt(range.maxExclusive);
  const checked = schema.refine((v) => isMultipleOf(v, precision), {
    message: `Must be a multiple of ${precision}.`,
  });
  return annotate(checked, { precision });
}

/** Points with precision 0.01. */
export const pt = (range: NumberRange) => decimal(PRECISION.hundredths, range);

/** Positive integer (pixel sizes, byte counts). */
export const positiveInt = () => z.int().min(1);

/**
 * Characters allowed in any deck string (01-canonical.md): XML 1.0 characters without
 * C0/C1 controls, lone surrogates, U+FFFE and U+FFFF. The `u` flag makes the pattern
 * operate on code points, so a lone surrogate never matches.
 */
const XML_CHARS = "\\u0020-\\u007E\\u00A0-\\uD7FF\\uE000-\\uFFFD\\u{10000}-\\u{10FFFF}";
export const SINGLE_LINE_PATTERN = new RegExp(`^[${XML_CHARS}]*$`, "u");
/** Same, plus `\n` and `\t`: only `Run.text` and `Slide.notes`. */
export const MULTI_LINE_PATTERN = new RegExp(`^[\\t\\n${XML_CHARS}]*$`, "u");

const CHARS_MESSAGE = "Contains a character that is not allowed (control or non-XML character).";

/** Deck string of at most `max` characters; `multiline` allows `\n` and `\t`. */
export function text(max: number, options: { multiline?: boolean; min?: number } = {}) {
  let schema = z.string().max(max);
  if (options.min !== undefined) schema = schema.min(options.min);
  return schema.regex(options.multiline === true ? MULTI_LINE_PATTERN : SINGLE_LINE_PATTERN, {
    message: CHARS_MESSAGE,
  });
}

/** `"#RRGGBB"`, upper case. */
export const ColorSchema = annotate(z.string().regex(/^#[0-9A-F]{6}$/), { upperCase: true });

const idPattern = (prefix: string) => new RegExp(`^${prefix}[1-9][0-9]{0,${LIMITS.idDigits - 1}}$`);
export const SLIDE_ID_PATTERN = idPattern("s");
export const ELEMENT_ID_PATTERN = idPattern("e");
export const ASSET_ID_PATTERN = /^[0-9a-f]{32}$/;

export const SlideIdSchema = z.string().regex(SLIDE_ID_PATTERN);
export const ElementIdSchema = z.string().regex(ELEMENT_ID_PATTERN);
/** 32 lower-case hex characters: the first half of SHA-256 of the cleaned bytes. */
export const AssetIdSchema = z.string().regex(ASSET_ID_PATTERN);

/** A field that refers to a manifest entry; `validate` checks it, `normalize` keeps the entry. */
export const AssetRefSchema = annotate(z.string().regex(ASSET_ID_PATTERN), { ref: "asset" });
/** A field that refers to a slide of the deck. */
export const SlideRefSchema = annotate(z.string().regex(SLIDE_ID_PATTERN), { ref: "slide" });

/** Provenance labels `template`, `layout`, `slot`: Latin letters, digits, `-`, `_`. */
export const LabelSchema = z.string().regex(new RegExp(`^[A-Za-z0-9_-]{1,${LIMITS.labelLength}}$`));

const FONT_NAME_CHARS = "\\p{L}\\p{N} ._-";

/** One character allowed in a font name; the importer cleans names with it. */
export const FONT_NAME_CHAR = new RegExp(`[${FONT_NAME_CHARS}]`, "u");

/** Font name: letters, digits, space, `.`, `-`, `_`. */
export const FontNameSchema = z
  .string()
  .regex(new RegExp(`^[${FONT_NAME_CHARS}]{1,${LIMITS.fontNameLength}}$`, "u"));

/** `http:`, `https:` or `mailto:` (case-insensitive, 08-security.md), at most 2048 characters. */
export const UrlSchema = text(LIMITS.urlLength).regex(/^(?:https?|mailto):/i, {
  message: "URL scheme must be http:, https: or mailto:.",
});
