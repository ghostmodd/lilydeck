// Safe HTML builder of `lilideck/render` (07-render.md, "Безопасность вывода").
//
// Guarantee: a string from the deck becomes escaped text or an escaped attribute value,
// never markup, a tag name, an attribute name or a CSS property name.
// - Tag, attribute and CSS property names come from the whitelists below. Their types are
//   literal unions, so a `string`-typed name does not compile; as defence in depth every
//   name is also checked at run time, and a miss throws `HtmlBuilderError` (a library
//   defect, never an input error).
// - Text and attribute values are always escaped (`& < > " '`); attribute values are always
//   double-quoted. `Html` is a branded string created only here, so unescaped strings are
//   not accepted as content.
// - CSS values are numbers (formatted here) or strings that callers build from sanitized
//   parts; strings are re-checked against a narrow character set and a whitelist of CSS
//   functions, so `url(`, `expression(`, `;` and quotes other than `'` cannot appear.
// - `href` and `src` values are re-checked against the allowed URL schemes.
import { UrlSchema } from "../schema/primitives.ts";
import type { Html } from "./contract.ts";

/** 07: the only tags that may appear in the output. */
export const HTML_TAGS = [
  "div",
  "p",
  "span",
  "br",
  "a",
  "img",
  "table",
  "colgroup",
  "col",
  "tbody",
  "tr",
  "td",
  "svg",
  "g",
  "path",
  "rect",
  "ellipse",
  "line",
  "polygon",
  "text",
  "tspan",
] as const;
export type HtmlTag = (typeof HTML_TAGS)[number];

/** 07: HTML attributes plus geometry and presentation attributes of SVG. */
export const HTML_ATTRIBUTES = [
  "class",
  "style",
  "href",
  "target",
  "rel",
  "src",
  "alt",
  "colspan",
  "rowspan",
  // SVG geometry
  "viewBox",
  "preserveAspectRatio",
  "width",
  "height",
  "x",
  "y",
  "dx",
  "dy",
  "rx",
  "ry",
  "cx",
  "cy",
  "r",
  "x1",
  "y1",
  "x2",
  "y2",
  "d",
  "points",
  "transform",
  // SVG presentation
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "text-anchor",
  "dominant-baseline",
  "font-size",
  "font-weight",
] as const;
/** `data-lilideck-*` attributes; the suffix is lower-case words joined by `-`. */
export type DataAttributeName = `data-lilideck-${string}`;
export type HtmlAttributeName = (typeof HTML_ATTRIBUTES)[number] | DataAttributeName;

/** CSS properties the renderers may set. Values: see `CSS_VALUE` below. */
export const CSS_PROPERTIES = [
  "position",
  "left",
  "top",
  "width",
  "height",
  "max-width",
  "max-height",
  "display",
  "flex-direction",
  "justify-content",
  "align-items",
  "box-sizing",
  "overflow",
  "margin",
  "margin-left",
  "padding",
  "padding-left",
  "padding-top",
  "padding-bottom",
  "transform",
  "background-color",
  "border",
  "border-left",
  "border-top",
  "border-right",
  "border-bottom",
  "border-collapse",
  "table-layout",
  "vertical-align",
  "border-radius",
  "opacity",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-align",
  "line-height",
  "white-space",
  "overflow-wrap",
  "image-orientation",
  "cursor",
] as const;
export type CssProperty = (typeof CSS_PROPERTIES)[number];

export type CssValue = string | number | undefined;
export type CssDeclarations = { readonly [P in CssProperty]?: CssValue };
export type AttributeValue = string | number | undefined;

/** `S` with every key outside the CSS whitelist mapped to `never`; `never` for `string` keys. */
export type CheckedStyle<S> = string extends keyof S
  ? never
  : { readonly [K in keyof S]: K extends CssProperty ? CssValue : never };

/**
 * `A` with every key outside the attribute whitelist mapped to `never` (so passing it does
 * not compile); `never` for records with computed `string` keys. `style` takes declarations.
 */
export type CheckedAttributes<A> = string extends keyof A
  ? never
  : {
      readonly [K in keyof A]: K extends "style"
        ? CheckedStyle<A[K]>
        : K extends HtmlAttributeName
          ? AttributeValue
          : never;
    };

export type HtmlContent = Html | false | null | undefined;

/** A whitelist violation: the renderer's own code is wrong. Never caused by input. */
export class HtmlBuilderError extends Error {
  override name = "HtmlBuilderError";
}

const TAGS: ReadonlySet<string> = new Set(HTML_TAGS);
const ATTRIBUTES: ReadonlySet<string> = new Set(HTML_ATTRIBUTES);
const PROPERTIES: ReadonlySet<string> = new Set(CSS_PROPERTIES);
const VOID_TAGS: ReadonlySet<string> = new Set(["br", "img", "col"]);
const DATA_ATTRIBUTE = /^data-lilideck-[a-z]+(?:-[a-z]+)*$/;

/** 07 "Адреса картинок": schemes allowed in `src`. */
export const ASSET_URL = /^(?:blob:|https?:|data:image\/(?:png|jpeg|gif)[;,])/i;

// Letters, digits, space and `# . , % ' ( ) _ -`: enough for lengths, colors, keywords,
// quoted font names and the whitelisted functions; no `;`, `:`, `"`, `\`, `/`, `<`, `>`.
const CSS_VALUE = /^[\p{L}\p{N} #.,%'()_-]*$/u;
const CSS_FUNCTION = /([\p{L}\p{N}_-]*)\(/gu;
const CSS_FUNCTIONS: ReadonlySet<string> = new Set(["rotate", "scale", "rgba"]);

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const SPECIAL = /[&<>"']/g;

/** Escapes `& < > " '`; the result is safe as text content and as a quoted attribute value. */
export function escapeHtml(value: string): string {
  return value.replace(SPECIAL, (c) => ESCAPES[c] ?? c);
}

/** Escaped text content. */
export function text(value: string): Html {
  return escapeHtml(value) as Html;
}

/** Concatenation; `false`, `null` and `undefined` are skipped. */
export function concat(parts: readonly HtmlContent[]): Html {
  let result = "";
  for (const part of parts) if (part) result += part;
  return result as Html;
}

const LARGEST = 1e9;
const SCALE = 1e6;

/**
 * Number for CSS and SVG: rounded to 6 decimals, clamped to ±1e9, shortest form without
 * exponent and without `-0`. Anything that is not a finite number becomes `0` (07).
 */
export function formatNumber(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0";
  const clamped = Math.min(Math.max(value, -LARGEST), LARGEST);
  const rounded = Math.round(clamped * SCALE) / SCALE;
  return rounded === 0 ? "0" : String(rounded);
}

/** Element from the tag whitelist with whitelisted attributes; values are escaped. */
export function element<const A extends CheckedAttributes<A> = Record<never, never>>(
  tag: HtmlTag,
  attributes?: A,
  children: readonly HtmlContent[] = [],
): Html {
  if (!TAGS.has(tag)) throw new HtmlBuilderError(`HTML builder: tag ${tag} is not allowed`);
  let open = `<${tag}`;
  if (attributes !== undefined) {
    for (const [name, value] of Object.entries(attributes as Record<string, unknown>)) {
      if (value === undefined) continue;
      if (!ATTRIBUTES.has(name) && !DATA_ATTRIBUTE.test(name)) {
        throw new HtmlBuilderError(`HTML builder: attribute ${name} is not allowed`);
      }
      open += ` ${name}="${escapeHtml(attributeValue(name, value))}"`;
    }
  }
  if (VOID_TAGS.has(tag)) {
    if (children.some(Boolean)) {
      throw new HtmlBuilderError(`HTML builder: <${tag}> cannot have children`);
    }
    return `${open}>` as Html;
  }
  return `${open}>${concat(children)}</${tag}>` as Html;
}

function attributeValue(name: string, value: unknown): string {
  if (name === "style") return style(value as CssDeclarations);
  if (typeof value === "number") return formatNumber(value);
  if (typeof value !== "string") {
    throw new HtmlBuilderError(`HTML builder: attribute ${name} must be a string or a number`);
  }
  // 07 "Ссылки": the same rule as `Link.url` of the deck.
  if (name === "href" && !UrlSchema.safeParse(value).success) {
    throw new HtmlBuilderError("HTML builder: href with a scheme that is not allowed");
  }
  if (name === "src" && !ASSET_URL.test(value)) {
    throw new HtmlBuilderError("HTML builder: src with a scheme that is not allowed");
  }
  return value;
}

/** `style` attribute value: `property:value` pairs joined by `;`, in insertion order. */
function style(declarations: CssDeclarations): string {
  const parts: string[] = [];
  for (const [property, value] of Object.entries(declarations)) {
    if (value === undefined) continue;
    if (!PROPERTIES.has(property)) {
      throw new HtmlBuilderError(`HTML builder: CSS property ${property} is not allowed`);
    }
    parts.push(`${property}:${cssValue(property, value)}`);
  }
  return parts.join(";");
}

function cssValue(property: string, value: unknown): string {
  if (typeof value === "number") return formatNumber(value);
  if (typeof value !== "string" || !CSS_VALUE.test(value)) {
    throw new HtmlBuilderError(`HTML builder: unsafe value of CSS property ${property}`);
  }
  for (const match of value.matchAll(CSS_FUNCTION)) {
    if (!CSS_FUNCTIONS.has(match[1] ?? "")) {
      throw new HtmlBuilderError(`HTML builder: CSS function in ${property} is not allowed`);
    }
  }
  return value;
}
