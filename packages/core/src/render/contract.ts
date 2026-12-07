/**
 * Feature contract, `render.ts` part (09-extensibility.md). `renderSlide` asks the
 * registered renderer of each element's `type` for an HTML string.
 */
import type { Deck, Slide } from "../schema/deck.ts";
import type { ElementBase, Transform } from "../schema/common.ts";
import type { CheckedAttributes, CssDeclarations, HtmlContent, HtmlTag } from "./html.ts";

export type {
  CheckedAttributes,
  CssDeclarations,
  CssProperty,
  CssValue,
  HtmlAttributeName,
  HtmlContent,
  HtmlTag,
} from "./html.ts";

/** Readers of untrusted values (any run-time type), shared with `RenderContext`. */
export { finite, opacity, record } from "./read.ts";

declare const htmlBrand: unique symbol;
/** Markup built by `RenderContext`: escaped text and whitelisted tags only. */
export type Html = string & { readonly [htmlBrand]: true };

/** A rectangle in points, relative to the element box. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** What `RenderContext.box` reads from an element. */
export type BoxSource = Partial<ElementBase & Transform>;

/**
 * Everything a feature renderer may use to produce markup. Output safety (07, "Безопасность
 * вывода") lives here, so a renderer never writes a tag, an attribute or a CSS value itself.
 *
 * The deck is untrusted: it may not have passed `validate` (07). Every method accepts
 * values of any run-time type without throwing and replaces invalid ones as 07 says.
 */
export interface RenderContext {
  readonly deck: Deck;
  readonly slide: Slide;

  /**
   * Host URL for an asset (`RenderOptions.assetUrl`), only if the asset is in the manifest
   * and the URL scheme is `blob:`, `https:`, `http:` or `data:image/(png|jpeg|gif)`;
   * otherwise undefined, and the renderer draws the grey placeholder (features/image.md).
   * An exception of the host callback propagates out of `renderSlide` (a host bug).
   */
  assetUrl(assetId: unknown): string | undefined;

  /** Escaped text content (`&`, `<`, `>`, `"`, `'`). The only way text enters the markup. */
  escapeText(value: unknown): Html;

  /**
   * Formats a number for CSS and SVG: shortest form, no exponent, no `-0`, at most 6
   * decimals. A value that is not a finite number becomes `0`.
   */
  number(value: unknown): string;

  /**
   * CSS color from `#RRGGBB` (re-checked; otherwise `#000000`) and an optional opacity
   * in (0, 1): `#RRGGBB`, or `rgba(r, g, b, a)` when the opacity is below 1.
   */
  color(color: unknown, opacity?: unknown): string;

  /**
   * CSS `font-family` value: `'<font>', 'Liberation Sans', Arial, sans-serif`. The font
   * name is re-checked against the schema rule, otherwise Arial is used.
   */
  fontFamily(font: unknown): string;

  /**
   * Estimated width in points of a single-line string at `size` points, from the built-in
   * Arial table (04-semantic.md, "Подгонка текста"; decisions.md I118), whatever the font.
   * A value that is not a string counts as empty; a size that is not a positive finite
   * number gives 0.
   */
  textWidth(text: unknown, size: unknown): number;

  /**
   * Element from the tag whitelist with whitelisted attribute names (checked by type and
   * at run time); values are escaped and double-quoted, `style` takes declarations with
   * whitelisted properties. `href` and `src` must already be checked URLs.
   */
  element<const A extends CheckedAttributes<A> = Record<never, never>>(
    tag: HtmlTag,
    attributes?: A,
    children?: readonly HtmlContent[],
  ): Html;

  /**
   * Wraps `content` in a link (07, "Ссылки"): `{ url }` with an allowed scheme gives
   * `<a href target="_blank" rel="noopener noreferrer">`, `{ slide }` gives
   * `<span data-lilideck-link-slide>`. A missing or invalid link returns `content` as is.
   */
  link(link: unknown, content: readonly HtmlContent[]): Html;

  /**
   * The element block (07, "Структура вывода"): `<div data-lilideck-element>` with
   * `position:absolute`, position and size in points, and `transform: rotate() scale()`
   * around the center when the element is rotated or flipped. `style` is appended.
   */
  box(element: BoxSource, style: CssDeclarations, children: readonly HtmlContent[]): Html;

  /**
   * A `TextBody` laid out in `area` (features/shape.md, "Рендер"): column flex block with
   * vertical alignment and `padding` = inset, `<p>` per paragraph, `<span>` per run,
   * bullets and numbers as text in a `LIST_INDENT` wide block. `style` is appended to
   * the block (e.g. a counter-flip). Not a text body: empty markup.
   */
  textBlock(body: unknown, area: Rect, style?: CssDeclarations): Html;
}

export interface FeatureRenderer<E> {
  /**
   * HTML for one element, absolutely positioned within the slide box. Pure. `element` is
   * untrusted: its fields may have any run-time type, and the renderer must not throw on
   * them. All markup comes from `context`, so the output is safe to insert as is.
   */
  render(element: E, context: RenderContext): Html;
}
