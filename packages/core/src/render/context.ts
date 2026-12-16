// `RenderContext` implementation: sanitizing value readers, links, element boxes and the
// text block shared by every feature that holds a `TextBody` (07-render.md, features/*.md).
import { arialWidth } from "../internal/text/width.ts";
import type { AssetMeta } from "../schema/asset.ts";
import type { Deck, Slide } from "../schema/deck.ts";
import { listLevel, listNumbers } from "../schema/numbering.ts";
import {
  ASSET_ID_PATTERN,
  ColorSchema,
  FontNameSchema,
  SLIDE_ID_PATTERN,
  UrlSchema,
} from "../schema/primitives.ts";
import { DEFAULT_INSET, TEXT_LAYOUT } from "../schema/text.ts";
import type { BoxSource, Html, Rect, RenderContext } from "./contract.ts";
import {
  ASSET_URL,
  type CssDeclarations,
  type HtmlContent,
  concat,
  element,
  formatNumber,
  text,
} from "./html.ts";
import { finite, opacity, record } from "./read.ts";

export interface RenderOptions {
  /** URL for the `src` attribute of a picture; undefined draws the placeholder (07). */
  assetUrl?: (id: string, meta: AssetMeta) => string | undefined;
}

type Loose = Readonly<Record<string, unknown>>;

const pt = (value: unknown): string => `${formatNumber(value)}pt`;

const FALLBACK_COLOR = "#000000";
const FALLBACK_FONT = "Arial";
const FONT_FALLBACKS = "'Liberation Sans', Arial, sans-serif";

function hexColor(value: unknown): string {
  return ColorSchema.safeParse(value).success ? (value as string) : FALLBACK_COLOR;
}

const VALIGN: Readonly<Record<string, string>> = {
  top: "flex-start",
  middle: "center",
  bottom: "flex-end",
};
const ALIGN: Readonly<Record<string, string>> = {
  left: "left",
  center: "center",
  right: "right",
  justify: "justify",
};

/** Table lookup that ignores inherited keys such as `__proto__` and `constructor`. */
function lookup(table: Readonly<Record<string, string>>, key: unknown, fallback: string): string {
  return typeof key === "string" && Object.hasOwn(table, key) ? (table[key] as string) : fallback;
}

export function createRenderContext(
  deck: Deck,
  slide: Slide,
  options: RenderOptions,
): RenderContext {
  const number = formatNumber;

  function color(value: unknown, alpha?: unknown): string {
    const hex = hexColor(value);
    if (alpha === undefined) return hex;
    const a = opacity(alpha);
    if (a >= 1) return hex;
    const channel = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${number(a)})`;
  }

  function fontFamily(font: unknown): string {
    const name = FontNameSchema.safeParse(font).success ? (font as string) : FALLBACK_FONT;
    return `'${name}', ${FONT_FALLBACKS}`;
  }

  function assetUrl(assetId: unknown): string | undefined {
    if (options.assetUrl === undefined) return undefined;
    if (typeof assetId !== "string" || !ASSET_ID_PATTERN.test(assetId)) return undefined;
    const assets = record(deck.assets);
    if (assets === undefined || !Object.hasOwn(assets, assetId)) return undefined;
    const meta = record(assets[assetId]);
    if (meta === undefined) return undefined;
    const url = options.assetUrl(assetId, meta as AssetMeta);
    return typeof url === "string" && ASSET_URL.test(url) ? url : undefined;
  }

  function link(value: unknown, content: readonly HtmlContent[]): Html {
    const target = record(value);
    if (target !== undefined && UrlSchema.safeParse(target.url).success) {
      return element(
        "a",
        {
          href: target.url as string,
          target: "_blank",
          rel: "noopener noreferrer",
          style: { color: "inherit", "text-decoration": "none" },
        },
        content,
      );
    }
    if (
      target !== undefined &&
      typeof target.slide === "string" &&
      SLIDE_ID_PATTERN.test(target.slide)
    ) {
      return element(
        "span",
        { "data-lilydeck-link-slide": target.slide, style: { cursor: "pointer" } },
        content,
      );
    }
    return concat(content);
  }

  function box(source: BoxSource, style: CssDeclarations, children: readonly HtmlContent[]): Html {
    const loose = source as Loose;
    const flipH = loose.flipH === true;
    const flipV = loose.flipV === true;
    const rotation = finite(loose.rotation);
    const transform =
      rotation !== 0 || flipH || flipV
        ? `rotate(${number(rotation)}deg) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})`
        : undefined;
    return element(
      "div",
      {
        "data-lilydeck-element": typeof loose.id === "string" ? loose.id : undefined,
        style: {
          position: "absolute",
          left: pt(loose.x),
          top: pt(loose.y),
          width: pt(loose.w),
          height: pt(loose.h),
          transform,
          ...style,
        },
      },
      children,
    );
  }

  function textBlock(body: unknown, area: Rect, style: CssDeclarations = {}): Html {
    const textBody = record(body);
    if (textBody === undefined) return concat([]);
    const inset = record(textBody.inset) ?? DEFAULT_INSET;
    const paragraphs = Array.isArray(textBody.paragraphs)
      ? textBody.paragraphs.map((p) => record(p) ?? {})
      : [];
    const numbers = listNumbers(paragraphs);
    const whiteSpace = textBody.wrap === false ? "pre" : "pre-wrap";
    return element(
      "div",
      {
        style: {
          position: "absolute",
          left: pt(area.x),
          top: pt(area.y),
          width: pt(area.w),
          height: pt(area.h),
          "box-sizing": "border-box",
          padding: `${pt(inset.t)} ${pt(inset.r)} ${pt(inset.b)} ${pt(inset.l)}`,
          display: "flex",
          "flex-direction": "column",
          "justify-content": lookup(VALIGN, textBody.valign, "flex-start"),
          ...style,
        },
      },
      paragraphs.map((p, i) => paragraph(p, numbers[i], whiteSpace)),
    );
  }

  function paragraph(source: Loose, listNumber: number | undefined, whiteSpace: string): Html {
    const runs = Array.isArray(source.runs) ? source.runs.map((r) => record(r) ?? {}) : [];
    const first = runs[0] ?? {};
    const lineSpacing = source.lineSpacing === undefined ? 1 : finite(source.lineSpacing);
    const marker =
      source.list === "bullet"
        ? TEXT_LAYOUT.BULLET_CHAR
        : listNumber !== undefined
          ? `${listNumber}.`
          : undefined;
    const level = listLevel(source.level);
    const texts = runs.map((r) => (typeof r.text === "string" ? r.text : ""));
    // An empty paragraph, or one ending with a line break, still takes a line.
    const last = texts.join("");
    const trailingBreak = last === "" || last.endsWith("\n");
    return element(
      "p",
      {
        style: {
          margin: "0",
          "padding-top": pt(source.spaceBefore),
          "padding-bottom": pt(source.spaceAfter),
          "padding-left":
            marker === undefined ? undefined : pt(TEXT_LAYOUT.LIST_INDENT * (level + 1)),
          "text-align": lookup(ALIGN, source.align, "left"),
          "line-height": number(lineSpacing * TEXT_LAYOUT.LINE_HEIGHT),
          "font-size": pt(first.size),
          "white-space": whiteSpace,
          "overflow-wrap": "break-word",
        },
      },
      [
        marker !== undefined &&
          element(
            "span",
            {
              style: {
                display: "inline-block",
                width: pt(TEXT_LAYOUT.LIST_INDENT),
                "margin-left": pt(-TEXT_LAYOUT.LIST_INDENT),
                "font-family": fontFamily(first.font),
                "font-size": pt(first.size),
                color: color(first.color),
              },
            },
            [text(marker)],
          ),
        ...runs.map((r, i) => link(r.link, [run(r, texts[i] ?? "")])),
        trailingBreak && element("br"),
      ],
    );
  }

  function run(source: Loose, value: string): Html {
    const decorations = [
      source.underline === true ? "underline" : "",
      source.strike === true ? "line-through" : "",
    ].filter(Boolean);
    return element(
      "span",
      {
        style: {
          "font-family": fontFamily(source.font),
          "font-size": pt(source.size),
          color: color(source.color),
          "font-weight": source.bold === true ? "bold" : "normal",
          "font-style": source.italic === true ? "italic" : "normal",
          "text-decoration": decorations.length > 0 ? decorations.join(" ") : "none",
        },
      },
      [text(value)],
    );
  }

  return {
    deck,
    slide,
    assetUrl,
    escapeText: (value) => text(typeof value === "string" ? value : ""),
    number,
    color,
    fontFamily,
    textWidth: (value, size) =>
      typeof value === "string" && typeof size === "number" && Number.isFinite(size) && size > 0
        ? arialWidth(value, size)
        : 0,
    element,
    link,
    box,
    textBlock,
  };
}
