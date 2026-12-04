/** Reading `a:xfrm` (and `p:xfrm` of graphic frames) into boxes in points, unrounded. */
import { EMU_PER_PT } from "../internal/units.ts";
import { child, elements, is, type XmlNode } from "../internal/xml/index.ts";
import type { PlacedBox } from "./contract.ts";
import type { GroupFrame } from "./group.ts";
import { NS, boolAttr, intAttr } from "./ooxml.ts";

/** The transform element of a shape tree node: `p:spPr/a:xfrm`, `p:grpSpPr/a:xfrm` or `p:xfrm`. */
export function xfrmOf(node: XmlNode): XmlNode | undefined {
  const direct = child(node, NS.p, "xfrm");
  if (direct !== undefined) return direct;
  for (const props of elements(node)) {
    if (is(props, NS.p, "spPr") || is(props, NS.p, "grpSpPr")) return child(props, NS.a, "xfrm");
  }
  return undefined;
}

/** Box of an `a:xfrm` with `a:off` and `a:ext`; undefined when either is missing. */
export function readXfrm(xfrm: XmlNode): PlacedBox | undefined {
  const off = child(xfrm, NS.a, "off");
  const ext = child(xfrm, NS.a, "ext");
  const x = intAttr(off, "x");
  const y = intAttr(off, "y");
  const w = intAttr(ext, "cx");
  const h = intAttr(ext, "cy");
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
  return {
    x: x / EMU_PER_PT,
    y: y / EMU_PER_PT,
    w: w / EMU_PER_PT,
    h: h / EMU_PER_PT,
    rotation: (intAttr(xfrm, "rot") ?? 0) / 60_000,
    flipH: boolAttr(xfrm, "flipH") ?? false,
    flipV: boolAttr(xfrm, "flipV") ?? false,
  };
}

/** Group frame of a `p:grpSp`; a group without a transform maps children unchanged. */
export function readGroupFrame(group: XmlNode): GroupFrame | undefined {
  const xfrm = xfrmOf(group);
  const box = xfrm === undefined ? undefined : readXfrm(xfrm);
  if (xfrm === undefined || box === undefined) return undefined;
  const chOff = child(xfrm, NS.a, "chOff");
  const chExt = child(xfrm, NS.a, "chExt");
  // Without a child coordinate system the children use the group's own coordinates.
  const pt = (value: number | undefined, fallback: number) =>
    value === undefined ? fallback : value / EMU_PER_PT;
  return {
    box,
    child: {
      x: pt(intAttr(chOff, "x"), box.x),
      y: pt(intAttr(chOff, "y"), box.y),
      w: pt(intAttr(chExt, "cx"), box.w),
      h: pt(intAttr(chExt, "cy"), box.h),
    },
  };
}
