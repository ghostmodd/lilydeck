/**
 * DrawingML writers shared by feature exporters (06-export.md, features/shape.md "Экспорт").
 * Pure functions over `ExportContext`; every enumeration goes through a lookup table, so
 * no deck string ever becomes an XML value without a mapping. Features reach this module only
 * through the re-exports of `contract.ts`.
 */
import { LIST_AUTONUMBER, PARAGRAPH_ALIGN, TEXT_ANCHOR } from "../internal/ooxml/text.ts";
import { HYPERLINK_COLOR_EXTENSION, NS, SLIDE_JUMP_ACTION } from "../internal/ooxml/vocabulary.ts";
import { el, text, type XmlContent, type XmlFragment } from "../internal/xml/index.ts";
import type { ElementBase, Fill, Link, Stroke, Transform } from "../schema/common.ts";
import {
  DEFAULT_INSET,
  TEXT_LAYOUT,
  type Paragraph,
  type Run,
  type TextBody,
} from "../schema/text.ts";
import type { ExportContext, Units } from "./contract.ts";

/**
 * `cSld/@name` of a slide and `p:cNvPr/@name` of an object: `lilideck:<id>`, so import can
 * restore canonical ids (01-canonical.md, "Идентификаторы").
 */
export { objectName } from "../internal/ooxml/vocabulary.ts";

/** `#RRGGBB` to the six hex digits of `a:srgbClr/@val`. */
export const hexColor = (color: string): string => color.slice(1);

/** `a:solidFill/a:srgbClr`, with `a:alpha` when the opacity is below 1. */
export function solidFill(color: string, opacity: number, units: Units): XmlFragment {
  return el("a:solidFill", {}, [
    el("a:srgbClr", { val: hexColor(color) }, [
      opacity < 1 && el("a:alpha", { val: units.fractionToPercentage(opacity) }),
    ]),
  ]);
}

/** Fill of a shape, always explicit: `a:solidFill` or `a:noFill`. */
export function fillProperties(fill: Fill | undefined, units: Units): XmlFragment {
  return fill === undefined ? el("a:noFill") : solidFill(fill.color, fill.opacity ?? 1, units);
}

/**
 * `a:prstDash` values by canonical dash (features/shape.md, "Экспорт"). Release 0.1 has no
 * `Stroke.dash`, so every stroke is `solid`; stage 5 adds the field to `StrokeSchema` and
 * the other rows start being used without changes here.
 */
export const DASH_PRESETS = { solid: "solid", dash: "dash", dot: "sysDot" } as const;
type Dash = keyof typeof DASH_PRESETS;

/** Outline of a shape, always explicit: `a:ln` with a fill and a dash, or `a:ln/a:noFill`. */
export function lineProperties(stroke: Stroke | undefined, units: Units): XmlFragment {
  if (stroke === undefined) return el("a:ln", {}, [el("a:noFill")]);
  const dash: Dash = (stroke as Stroke & { dash?: Dash }).dash ?? "solid";
  return el("a:ln", { w: units.ptToEmu(stroke.width) }, [
    solidFill(stroke.color, stroke.opacity ?? 1, units),
    el("a:prstDash", { val: DASH_PRESETS[dash] }),
  ]);
}

/** `a:xfrm`: offset and extent in EMU, rotation in 60000ths of a degree, flips. */
export function transform(element: ElementBase & Partial<Transform>, units: Units): XmlFragment {
  const rotation = element.rotation ?? 0;
  return el(
    "a:xfrm",
    {
      rot: rotation === 0 ? undefined : units.degreesToAngle(rotation),
      flipH: element.flipH === true ? 1 : undefined,
      flipV: element.flipV === true ? 1 : undefined,
    },
    [
      el("a:off", { x: units.ptToEmu(element.x), y: units.ptToEmu(element.y) }),
      el("a:ext", { cx: units.ptToEmu(element.w), cy: units.ptToEmu(element.h) }),
    ],
  );
}

/** `a:prstGeom` with an empty `a:avLst`; `preset` comes from a feature's lookup table. */
export function presetGeometry(preset: string): XmlFragment {
  return el("a:prstGeom", { prst: preset }, [el("a:avLst")]);
}

/**
 * `a:hlinkClick` for a URL (external relationship) or a slide (slide relationship), with
 * the extension that keeps the run color (features/shape.md; decisions.md V3).
 */
export function hyperlinkClick(link: Link, context: ExportContext): XmlFragment {
  const isUrl = "url" in link;
  return el(
    "a:hlinkClick",
    {
      "r:id": isUrl ? context.hyperlink(link.url) : context.slideLink(link.slide),
      action: isUrl ? undefined : SLIDE_JUMP_ACTION,
    },
    [
      el("a:extLst", {}, [
        el("a:ext", { uri: HYPERLINK_COLOR_EXTENSION }, [
          el("ahyp:hlinkClr", { "xmlns:ahyp": NS.hyperlinkColor, val: "tx" }),
        ]),
      ]),
    ],
  );
}

/** `a:bodyPr`: anchor, insets, wrap, and always `a:noAutofit`. */
export function bodyProperties(body: TextBody, units: Units): XmlFragment {
  const inset = body.inset ?? DEFAULT_INSET;
  return el(
    "a:bodyPr",
    {
      wrap: body.wrap === false ? "none" : "square",
      lIns: units.ptToEmu(inset.l),
      tIns: units.ptToEmu(inset.t),
      rIns: units.ptToEmu(inset.r),
      bIns: units.ptToEmu(inset.b),
      anchor: TEXT_ANCHOR[body.valign ?? "top"],
    },
    [el("a:noAutofit")],
  );
}

/** Bullet of a list paragraph (01-canonical.md: `•` and arabic numbers with a period). */
const LIST_BULLET = {
  bullet: () => el("a:buChar", { char: TEXT_LAYOUT.BULLET_CHAR }),
  number: () => el("a:buAutoNum", { type: LIST_AUTONUMBER.number }),
} as const;

/** The `a:p` elements of a text body. */
export function paragraphs(items: readonly Paragraph[], context: ExportContext): XmlFragment[] {
  return items.map((paragraph) => writeParagraph(paragraph, context));
}

function writeParagraph(paragraph: Paragraph, context: ExportContext): XmlFragment {
  const { units } = context;
  const list = paragraph.list;
  const level = paragraph.level ?? 0;
  const first = paragraph.runs[0];
  const last = paragraph.runs.at(-1);
  if (first === undefined || last === undefined) throw new Error("exportPptx: empty paragraph");
  const properties = el(
    "a:pPr",
    {
      marL: list === undefined ? 0 : units.ptToEmu(TEXT_LAYOUT.LIST_INDENT * (level + 1)),
      lvl: list === undefined ? undefined : level,
      indent: list === undefined ? 0 : -units.ptToEmu(TEXT_LAYOUT.LIST_INDENT),
      algn: PARAGRAPH_ALIGN[paragraph.align ?? "left"],
    },
    [
      el("a:lnSpc", {}, [
        el("a:spcPct", { val: units.fractionToPercentage(paragraph.lineSpacing ?? 1) }),
      ]),
      el("a:spcBef", {}, [
        el("a:spcPts", { val: units.ptToCentipoints(paragraph.spaceBefore ?? 0) }),
      ]),
      el("a:spcAft", {}, [
        el("a:spcPts", { val: units.ptToCentipoints(paragraph.spaceAfter ?? 0) }),
      ]),
      list !== undefined && el("a:buFont", { typeface: first.font }),
      list === undefined ? el("a:buNone") : LIST_BULLET[list](),
    ],
  );
  return el("a:p", {}, [
    properties,
    ...paragraph.runs.flatMap((run) => writeRun(run, context)),
    runProperties("a:endParaRPr", last, context),
  ]);
}

/** A run; each `\n` becomes `a:br` with the same properties, empty pieces are skipped. */
function writeRun(value: Run, context: ExportContext): XmlContent[] {
  return value.text
    .split("\n")
    .flatMap((piece, index) => [
      index > 0 && el("a:br", {}, [runProperties("a:rPr", value, context)]),
      piece !== "" &&
        el("a:r", {}, [runProperties("a:rPr", value, context), el("a:t", {}, [text(piece)])]),
    ]);
}

/** Character properties, all explicit; `b` and `i` always written; no language. */
function runProperties(
  name: "a:rPr" | "a:endParaRPr",
  value: Run,
  context: ExportContext,
): XmlFragment {
  const { units } = context;
  return el(
    name,
    {
      sz: units.ptToCentipoints(value.size),
      b: value.bold === true ? 1 : 0,
      i: value.italic === true ? 1 : 0,
      u: value.underline === true ? "sng" : "none",
      strike: value.strike === true ? "sngStrike" : "noStrike",
    },
    [
      solidFill(value.color, 1, units),
      el("a:latin", { typeface: value.font }),
      el("a:ea", { typeface: value.font }),
      el("a:cs", { typeface: value.font }),
      value.link !== undefined && hyperlinkClick(value.link, context),
    ],
  );
}
