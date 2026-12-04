/**
 * Color resolution (05-import.md, "Цвета"): a DrawingML color choice with modifiers to
 * `#RRGGBB` and an opacity, through the master's color map and the theme's color scheme.
 */
import { PRECISION } from "../schema/limits.ts";
import { roundToStep } from "../schema/primitives.ts";
import { attr, elements, is, localName, type XmlNode } from "../internal/xml/index.ts";
import { NS, intAttr } from "./ooxml.ts";
import { presetColor } from "./preset_colors.ts";

export interface ResolvedColor {
  color: string;
  opacity: number;
}

export interface ColorEnvironment {
  /** Theme color scheme: `dk1`, `lt1`, …, `accent1`, `hlink`, each a color choice parent. */
  readonly scheme: ReadonlyMap<string, XmlNode>;
  /** Color map with overrides applied: `bg1` → `lt1`, `tx1` → `dk1`, … */
  readonly map: ReadonlyMap<string, string>;
}

/** Called once per approximation; the caller reports `import/color-fallback`. */
export type ColorFallback = (reason: string) => void;

const CHOICES = ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"] as const;
const DEFAULT_MAP: ReadonlyMap<string, string> = new Map([
  ["bg1", "lt1"],
  ["tx1", "dk1"],
  ["bg2", "lt2"],
  ["tx2", "dk2"],
]);
const MAPPED = new Set(["bg1", "tx1", "bg2", "tx2"]);
const BLACK = { r: 0, g: 0, b: 0 };

/** The color map of `p:clrMap` (or `a:overrideClrMapping`) over `base`. */
export function colorMap(
  node: XmlNode | undefined,
  base: ReadonlyMap<string, string> = DEFAULT_MAP,
): ReadonlyMap<string, string> {
  if (node === undefined) return base;
  const map = new Map(base);
  for (const key of MAPPED) {
    const value = attr(node, key);
    if (value !== undefined) map.set(key, value);
  }
  return map;
}

/** First color choice element inside `parent`. */
export function colorChoice(parent: XmlNode): XmlNode | undefined {
  return elements(parent).find((c) => CHOICES.some((name) => is(c, NS.a, name)));
}

export function resolveColor(
  parent: XmlNode,
  env: ColorEnvironment,
  fallback: ColorFallback,
  placeholderColor?: XmlNode,
): ResolvedColor | undefined {
  const choice = colorChoice(parent);
  if (choice === undefined) return undefined;
  return resolveChoice(choice, env, fallback, placeholderColor, 0);
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function resolveChoice(
  choice: XmlNode,
  env: ColorEnvironment,
  fallback: ColorFallback,
  placeholderColor: XmlNode | undefined,
  depth: number,
): ResolvedColor {
  const base = baseColor(choice, env, fallback, placeholderColor, depth);
  const color = applyModifiers(base, choice, fallback);
  return {
    color: `#${[color.r, color.g, color.b].map(hexByte).join("")}`,
    opacity: roundToStep(Math.min(1, Math.max(0, color.a)), PRECISION.hundredths),
  };
}

function baseColor(
  choice: XmlNode,
  env: ColorEnvironment,
  fallback: ColorFallback,
  placeholderColor: XmlNode | undefined,
  depth: number,
): Rgba {
  const kind = localName(choice.name);
  const val = attr(choice, "val");
  switch (kind) {
    case "srgbClr":
      return fromHex(val) ?? failed(fallback, `invalid RGB value "${val ?? ""}"`);
    case "sysClr":
      return (
        fromHex(attr(choice, "lastClr")) ??
        (val === "window" ? { r: 255, g: 255, b: 255, a: 1 } : undefined) ??
        (val === "windowText" ? { ...BLACK, a: 1 } : undefined) ??
        failed(fallback, `system color "${val ?? ""}" without a stored value`)
      );
    case "prstClr":
      return fromHex(presetColor(val ?? "")) ?? failed(fallback, `unknown preset "${val ?? ""}"`);
    case "scrgbClr":
      return {
        r: linearToSrgb(percent(choice, "r")),
        g: linearToSrgb(percent(choice, "g")),
        b: linearToSrgb(percent(choice, "b")),
        a: 1,
      };
    case "hslClr":
      return {
        ...hslToRgb(
          ((intAttr(choice, "hue") ?? 0) / 60_000 / 360) % 1,
          percent(choice, "sat"),
          percent(choice, "lum"),
        ),
        a: 1,
      };
    default:
      return schemeColor(val ?? "", env, fallback, placeholderColor, depth);
  }
}

function schemeColor(
  name: string,
  env: ColorEnvironment,
  fallback: ColorFallback,
  placeholderColor: XmlNode | undefined,
  depth: number,
): Rgba {
  if (depth > 3) return failed(fallback, "color reference loop");
  if (name === "phClr") {
    const ph = placeholderColor === undefined ? undefined : colorChoice(placeholderColor);
    if (ph === undefined) return failed(fallback, "phClr without a style color");
    return toRgba(resolveChoice(ph, env, fallback, undefined, depth + 1));
  }
  const mapped = MAPPED.has(name) ? (env.map.get(name) ?? DEFAULT_MAP.get(name) ?? name) : name;
  const entry = env.scheme.get(mapped);
  const choice = entry === undefined ? undefined : colorChoice(entry);
  if (choice === undefined) return failed(fallback, `scheme color "${name}" not in the theme`);
  return toRgba(resolveChoice(choice, env, fallback, undefined, depth + 1));
}

function toRgba(color: ResolvedColor): Rgba {
  const rgb = fromHex(color.color.slice(1)) ?? { ...BLACK, a: 1 };
  return { ...rgb, a: color.opacity };
}

function failed(fallback: ColorFallback, reason: string): Rgba {
  fallback(reason);
  return { ...BLACK, a: 1 };
}

/** `alpha`, `lumMod`, `lumOff`, `tint`, `shade` are applied in document order; others are ignored. */
function applyModifiers(color: Rgba, choice: XmlNode, fallback: ColorFallback): Rgba {
  let { r, g, b, a } = color;
  for (const modifier of elements(choice)) {
    const value = (intAttr(modifier, "val") ?? 0) / 100_000;
    const name = is(modifier, NS.a, localName(modifier.name)) ? localName(modifier.name) : "";
    switch (name) {
      case "alpha":
        a = value;
        break;
      case "lumMod":
      case "lumOff": {
        const hsl = rgbToHsl(r, g, b);
        hsl.l = name === "lumMod" ? hsl.l * value : hsl.l + value;
        hsl.l = Math.min(1, Math.max(0, hsl.l));
        ({ r, g, b } = hslToRgb(hsl.h, hsl.s, hsl.l));
        break;
      }
      case "tint":
        [r, g, b] = [r, g, b].map((c) => linearToSrgb(srgbToLinear(c) * value + (1 - value))) as [
          number,
          number,
          number,
        ];
        break;
      case "shade":
        [r, g, b] = [r, g, b].map((c) => linearToSrgb(srgbToLinear(c) * value)) as [
          number,
          number,
          number,
        ];
        break;
      default:
        fallback(`color modifier "${localName(modifier.name)}" ignored`);
    }
  }
  return { r, g, b, a };
}

function fromHex(value: string | undefined): Rgba | undefined {
  if (value === undefined || !/^[0-9A-Fa-f]{6}$/.test(value)) return undefined;
  const n = Number.parseInt(value, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
}

function hexByte(value: number): string {
  return Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
}

/** Attribute in thousandths of a percent as a fraction clamped to [0, 1]. */
function percent(node: XmlNode, local: string): number {
  return Math.min(1, Math.max(0, (intAttr(node, local) ?? 0) / 100_000));
}

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(linear: number): number {
  const c = Math.min(1, Math.max(0, linear));
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h / 6, s, l };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255 };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t0: number) => {
    const t = t0 < 0 ? t0 + 1 : t0 > 1 ? t0 - 1 : t0;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: channel(h + 1 / 3) * 255, g: channel(h) * 255, b: channel(h - 1 / 3) * 255 };
}
