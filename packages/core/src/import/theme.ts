/**
 * The parts of a theme the importer uses (05-import.md, "Цвета", "Шрифты"): color
 * scheme, major and minor fonts, style matrix for `p:style`.
 */
import { attr, child, elements, localName, type XmlNode } from "../internal/xml/index.ts";
import { NS } from "./ooxml.ts";

export interface ThemeFonts {
  latin: string;
  ea: string;
  cs: string;
}

export interface Theme {
  readonly scheme: ReadonlyMap<string, XmlNode>;
  readonly major: ThemeFonts;
  readonly minor: ThemeFonts;
  readonly fill: readonly XmlNode[];
  readonly line: readonly XmlNode[];
  readonly effect: readonly XmlNode[];
  readonly backgroundFill: readonly XmlNode[];
}

/** Built-in theme used when the master has no theme (05-import.md, "Недействительные связи"). */
export const EMPTY_THEME: Theme = {
  scheme: new Map(),
  major: { latin: "Arial", ea: "", cs: "" },
  minor: { latin: "Arial", ea: "", cs: "" },
  fill: [],
  line: [],
  effect: [],
  backgroundFill: [],
};

export function readTheme(root: XmlNode): Theme {
  const elementsNode = child(root, NS.a, "themeElements");
  const scheme = new Map<string, XmlNode>();
  const clrScheme = elementsNode === undefined ? undefined : child(elementsNode, NS.a, "clrScheme");
  for (const entry of clrScheme === undefined ? [] : elements(clrScheme)) {
    scheme.set(localName(entry.name), entry);
  }
  const fontScheme =
    elementsNode === undefined ? undefined : child(elementsNode, NS.a, "fontScheme");
  const fmt = elementsNode === undefined ? undefined : child(elementsNode, NS.a, "fmtScheme");
  const list = (name: string) => {
    const node = fmt === undefined ? undefined : child(fmt, NS.a, name);
    return node === undefined ? [] : elements(node);
  };
  return {
    scheme,
    major: fonts(fontScheme, "majorFont"),
    minor: fonts(fontScheme, "minorFont"),
    fill: list("fillStyleLst"),
    line: list("lnStyleLst"),
    effect: list("effectStyleLst"),
    backgroundFill: list("bgFillStyleLst"),
  };
}

function fonts(fontScheme: XmlNode | undefined, name: string): ThemeFonts {
  const node = fontScheme === undefined ? undefined : child(fontScheme, NS.a, name);
  const typeface = (local: string) => {
    const face = node === undefined ? undefined : child(node, NS.a, local);
    return face === undefined ? "" : (attr(face, "typeface") ?? "");
  };
  return { latin: typeface("latin") || "Arial", ea: typeface("ea"), cs: typeface("cs") };
}

/** Theme font reference (`+mj-lt`, `+mn-ea`, …) to a typeface; other names unchanged. */
export function themeTypeface(theme: Theme, typeface: string): string {
  const match = /^\+(mj|mn)-(lt|ea|cs)$/.exec(typeface);
  if (match === null) return typeface;
  const fonts = match[1] === "mj" ? theme.major : theme.minor;
  const script = match[2] === "lt" ? "latin" : match[2] === "ea" ? "ea" : "cs";
  return fonts[script] || fonts.latin;
}

/** Style matrix entry by OOXML index (05-import.md, `p:style`). */
export function themeStyle(
  theme: Theme,
  kind: "fill" | "line" | "effect",
  index: number,
): XmlNode | undefined {
  if (!Number.isInteger(index) || index <= 0) return undefined;
  if (kind === "fill" && index >= 1001) return theme.backgroundFill[index - 1001];
  return theme[kind][index - 1];
}
