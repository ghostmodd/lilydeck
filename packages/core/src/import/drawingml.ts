/**
 * DrawingML readers shared by feature importers (05-import.md, features/shape.md
 * "Импорт"): fill, line, effects and text of a shape tree node. The mirror of
 * `export/drawingml.ts`; features use it through `contract.ts`. Values outside schema
 * limits are clamped with `import/value-clamped`, losses are reported on
 * `ImportContext.diagnostics`, nothing throws on input.
 */
import {
  LIST_AUTONUMBER,
  PARAGRAPH_ALIGN,
  TEXT_ANCHOR,
  reverseTable,
} from "../internal/ooxml/text.ts";
import { emuToPt } from "../internal/units.ts";
import {
  attr,
  child,
  elements,
  is,
  localName,
  textContent,
  type XmlNode,
} from "../internal/xml/index.ts";
import type { Fill, Link, Stroke } from "../schema/common.ts";
import { LIMITS, PRECISION } from "../schema/limits.ts";
import { roundToStep } from "../schema/primitives.ts";
import {
  DEFAULT_INSET,
  TEXT_LAYOUT,
  type Paragraph,
  type Run,
  type TextBody,
} from "../schema/text.ts";
import type { ImportContext } from "./contract.ts";
import {
  NS,
  STRING_RULES,
  boolAttr,
  clamp,
  cleanString,
  fillElement,
  firstOf,
  intAttr,
  readFill,
  type ColorValue,
} from "./ooxml.ts";

/** Built-in text values (05-import.md, "Свойства текста", item 8). */
const BUILT_IN = { size: 18, color: "#000000" } as const;
/** `a:ln/@w` when no source sets it: 9525 EMU. */
const DEFAULT_LINE_EMU = 9525;
/** Fill of a shape with a picture fill and text (features/shape.md, "Импорт"). */
const PICTURE_FILL_COLOR = "#D9D9D9";
/** `a:pPr/@algn` → `Paragraph.align`; distributed variants become `justify`. */
const ALIGN_VALUES: ReadonlyMap<string, Paragraph["align"]> = new Map([
  ...reverseTable(PARAGRAPH_ALIGN),
  ["dist", "justify"],
  ["justLow", "justify"],
  ["thaiDist", "justify"],
]);
/** `a:bodyPr/@anchor` → `TextBody.valign`; vertical justification becomes `top`. */
const ANCHOR_VALUES: ReadonlyMap<string, TextBody["valign"]> = new Map([
  ...reverseTable(TEXT_ANCHOR),
  ["just", "top"],
  ["dist", "top"],
]);

function opacityField(
  color: ColorValue,
  field: string,
  context: ImportContext,
): { color: string; opacity?: number } | undefined {
  if (color.opacity <= 0) {
    context.diagnostics.add("import/value-clamped", "Fully transparent fill or stroke removed.", {
      data: { field: `${field}.opacity`, value: color.opacity },
    });
    return undefined;
  }
  return color.opacity < 1
    ? { color: color.color, opacity: color.opacity }
    : { color: color.color };
}

/** Explicit fill along the placeholder chain, else `p:style/a:fillRef` through the theme. */
export function readShapeFill(
  spPrs: readonly (XmlNode | undefined)[],
  style: XmlNode | undefined,
  context: ImportContext,
): Fill | undefined {
  let element = spPrs.map(fillElement).find((f) => f !== undefined);
  let placeholderColor: XmlNode | undefined;
  if (element === undefined && style !== undefined) {
    const ref = child(style, NS.a, "fillRef");
    element = context.themeStyle("fill", intAttr(ref, "idx") ?? 0);
    placeholderColor = ref;
  }
  if (element === undefined) return undefined;
  const choice = readFill(element, (parent) => context.resolveColor(parent, placeholderColor));
  switch (choice.kind) {
    case "solid":
      return choice.color === undefined ? undefined : opacityField(choice.color, "fill", context);
    case "gradient":
    case "pattern":
      context.diagnostics.add("import/fill-degraded", `Fill ${choice.kind} replaced by a color.`, {
        data: { kind: choice.kind },
      });
      return choice.color === undefined ? undefined : opacityField(choice.color, "fill", context);
    case "picture":
      context.diagnostics.add(
        "import/fill-degraded",
        "Picture fill of a shape with text replaced by a color.",
        {
          data: { kind: "picture" },
        },
      );
      return { color: PICTURE_FILL_COLOR };
    case "group":
      context.diagnostics.add("import/fill-degraded", "Group fill dropped.", {
        data: { kind: "group" },
      });
      return undefined;
    default:
      return undefined;
  }
}

/** `a:ln` along the placeholder chain over `p:style/a:lnRef` through the theme. */
export function readStroke(
  spPrs: readonly (XmlNode | undefined)[],
  style: XmlNode | undefined,
  context: ImportContext,
): Stroke | undefined {
  const explicit = spPrs
    .map((s) => (s === undefined ? undefined : child(s, NS.a, "ln")))
    .find((l) => l !== undefined);
  const ref = style === undefined ? undefined : child(style, NS.a, "lnRef");
  const themed =
    ref === undefined ? undefined : context.themeStyle("line", intAttr(ref, "idx") ?? 0);
  return strokeOf(explicit, themed, ref, context);
}

/**
 * A line element of another name with the content of `a:ln` (`a:lnL`, `a:lnR`, `a:lnT`,
 * `a:lnB` of a table cell), by the rules of `readStroke`; `a:noFill` gives undefined.
 */
export function readLine(line: XmlNode, context: ImportContext): Stroke | undefined {
  return strokeOf(line, undefined, undefined, context);
}

function strokeOf(
  explicit: XmlNode | undefined,
  themed: XmlNode | undefined,
  ref: XmlNode | undefined,
  context: ImportContext,
): Stroke | undefined {
  if (explicit === undefined && themed === undefined) return undefined;
  const lines = [explicit, themed].filter((l): l is XmlNode => l !== undefined);

  const ownFill = fillElement(explicit);
  const fillNode = ownFill ?? fillElement(themed);
  if (fillNode === undefined) return undefined;
  const placeholderColor = ownFill === undefined ? ref : undefined;
  const choice = readFill(fillNode, (parent) => context.resolveColor(parent, placeholderColor));
  if (choice.kind === "none" || choice.kind === "group" || choice.kind === "picture")
    return undefined;
  if (choice.kind !== "solid") {
    context.diagnostics.add("import/stroke-degraded", `Line ${choice.kind} replaced by a color.`, {
      data: { kind: choice.kind },
    });
  }
  if (choice.color === undefined) return undefined;
  const color = opacityField(choice.color, "stroke", context);
  if (color === undefined) return undefined;

  const emu = lines.map((l) => intAttr(l, "w")).find((w) => w !== undefined) ?? DEFAULT_LINE_EMU;
  const raw = emuToPt(emu);
  const width = clamp(raw, PRECISION.hundredths, LIMITS.strokeWidth.max);
  if (width.clamped) {
    context.diagnostics.add("import/value-clamped", "Line width clamped to the schema range.", {
      data: { field: "stroke.width", value: raw },
    });
  }
  const dash = lines
    .map((l) => firstOf(l, NS.a, ["prstDash", "custDash"]))
    .find((d) => d !== undefined);
  const head = lines.map((l) => child(l, NS.a, "headEnd")).find((d) => d !== undefined);
  const tail = lines.map((l) => child(l, NS.a, "tailEnd")).find((d) => d !== undefined);
  const compound = lines.map((l) => attr(l, "cmpd")).find((c) => c !== undefined);
  if (
    (dash !== undefined &&
      !(is(dash, NS.a, "prstDash") && (attr(dash, "val") ?? "solid") === "solid")) ||
    [head, tail].some((end) => end !== undefined && (attr(end, "type") ?? "none") !== "none") ||
    (compound !== undefined && compound !== "sng")
  ) {
    context.diagnostics.add("import/stroke-degraded", "Line dash, ends or compound type dropped.");
  }
  return { ...color, width: width.value };
}

const EFFECTS = ["effectLst", "effectDag", "scene3d", "sp3d"];

/** Reports visible effects of the node or of its `p:style/a:effectRef` (`import/effect-dropped`). */
export function reportEffects(
  spPrs: readonly (XmlNode | undefined)[],
  style: XmlNode | undefined,
  context: ImportContext,
): void {
  const own = spPrs[0];
  const explicit =
    own === undefined ? [] : elements(own).filter((c) => EFFECTS.some((e) => is(c, NS.a, e)));
  const visible = explicit.some((e) => !is(e, NS.a, "effectLst") || elements(e).length > 0);
  const effectList = explicit.find((e) => is(e, NS.a, "effectLst"));
  const ref = style === undefined ? undefined : child(style, NS.a, "effectRef");
  const themed =
    effectList === undefined ? context.themeStyle("effect", intAttr(ref, "idx") ?? 0) : undefined;
  const themedVisible =
    themed !== undefined &&
    elements(themed).some(
      (e) => EFFECTS.some((name) => is(e, NS.a, name)) && elements(e).length > 0,
    );
  if (visible || themedVisible) {
    context.diagnostics.add("import/effect-dropped", "Shadows and other effects dropped.");
  }
}

/** Run properties resolved from the sources, before the built-in values. */
interface TextScope {
  readonly context: ImportContext;
  /** Paragraph-level property sources for a list level, nearest first. */
  readonly levelSources: (level: number) => readonly XmlNode[];
  readonly fontScale: number;
  readonly lineReduction: number;
  readonly styleColor: XmlNode | undefined;
}

/**
 * Text of a shape tree node (05-import.md, "Свойства текста"; features/shape.md "Текст"):
 * `p:txBody` of `node`, body properties along `chain`, run and paragraph properties
 * through `ImportContext.textLevelSources`. Undefined without a text body.
 */
export async function readTextBody(
  node: XmlNode,
  chain: readonly XmlNode[],
  style: XmlNode | undefined,
  context: ImportContext,
): Promise<TextBody | undefined> {
  const body = child(node, NS.p, "txBody");
  if (body === undefined) return undefined;
  const bodyPrs = chain
    .map((n) => child(n, NS.p, "txBody"))
    .map((b) => (b === undefined ? undefined : child(b, NS.a, "bodyPr")))
    .filter((b): b is XmlNode => b !== undefined);
  const fromBody = (local: string) =>
    bodyPrs.map((b) => attr(b, local)).find((v) => v !== undefined);

  const text: TextBody = { paragraphs: [] };
  const anchor = fromBody("anchor");
  const valign = anchor === undefined ? undefined : ANCHOR_VALUES.get(anchor);
  if (valign !== undefined && valign !== "top") text.valign = valign;
  if (anchor === "just" || anchor === "dist") {
    context.diagnostics.add("import/text-degraded", "Vertical justification dropped.");
  }
  const inset: { l: number; t: number; r: number; b: number } = { ...DEFAULT_INSET };
  for (const [side, local] of [
    ["l", "lIns"],
    ["t", "tIns"],
    ["r", "rIns"],
    ["b", "bIns"],
  ] as const) {
    const emu = intAttr(
      bodyPrs.find((b) => attr(b, local) !== undefined),
      local,
    );
    if (emu === undefined) continue;
    const value = clamp(emuToPt(emu), LIMITS.spacing.min, LIMITS.spacing.max);
    if (value.clamped) {
      context.diagnostics.add("import/value-clamped", "Text inset clamped.", {
        data: { field: `text.inset.${side}`, value: emuToPt(emu) },
      });
    }
    inset[side] = value.value;
  }
  if (
    Object.entries(inset).some(([k, v]) => DEFAULT_INSET[k as keyof typeof DEFAULT_INSET] !== v)
  ) {
    text.inset = inset;
  }
  if (fromBody("wrap") === "none") text.wrap = false;
  if ((fromBody("vert") ?? "horz") !== "horz" || (Number(fromBody("numCol") ?? "1") || 1) > 1) {
    context.diagnostics.add("import/text-degraded", "Vertical text or columns dropped.");
  }
  const autofit = bodyPrs
    .map((b) => firstOf(b, NS.a, ["noAutofit", "normAutofit", "spAutoFit"]))
    .find((a) => a !== undefined);
  const normal = autofit !== undefined && is(autofit, NS.a, "normAutofit");
  const scope: TextScope = {
    context,
    levelSources: (level) => context.textLevelSources(node, level),
    fontScale: normal ? (intAttr(autofit, "fontScale") ?? 100_000) / 100_000 : 1,
    lineReduction: normal ? (intAttr(autofit, "lnSpcReduction") ?? 0) / 100_000 : 0,
    styleColor: style === undefined ? undefined : child(style, NS.a, "fontRef"),
  };
  for (const p of elements(body).filter((c) => is(c, NS.a, "p"))) {
    await pace(scope);
    text.paragraphs.push(await readParagraph(p, scope));
  }
  return text.paragraphs.length === 0 ? undefined : text;
}

/**
 * Text of a table cell `a:tc` (features/table.md, "Импорт"): paragraphs of its `a:txBody`
 * by the rules of `readTextBody`; vertical alignment and inset from `a:tcPr/@anchor` and
 * `@marL`, `@marT`, `@marR`, `@marB`; never `wrap`. Paragraph-level sources are the
 * cell's own `a:lstStyle`, then `styleSources` (the table style), then those of the
 * graphic frame `frame` through `ImportContext.textLevelSources`. Undefined when the cell
 * has no paragraph, or only one bare `a:p` (how export writes a cell without text).
 */
export async function readCellText(
  tc: XmlNode,
  frame: XmlNode,
  styleSources: readonly XmlNode[],
  context: ImportContext,
): Promise<TextBody | undefined> {
  const body = child(tc, NS.a, "txBody");
  const items = body === undefined ? [] : elements(body).filter((c) => is(c, NS.a, "p"));
  const first = items[0];
  if (first === undefined || (items.length === 1 && elements(first).length === 0)) {
    return undefined;
  }
  const tcPr = child(tc, NS.a, "tcPr");
  const text: TextBody = { paragraphs: [] };
  const anchor = tcPr === undefined ? undefined : attr(tcPr, "anchor");
  const valign = anchor === undefined ? undefined : ANCHOR_VALUES.get(anchor);
  if (valign !== undefined && valign !== "top") text.valign = valign;
  if (anchor === "just" || anchor === "dist") {
    context.diagnostics.add("import/text-degraded", "Vertical justification dropped.");
  }
  if ((tcPr === undefined ? "horz" : (attr(tcPr, "vert") ?? "horz")) !== "horz") {
    context.diagnostics.add("import/text-degraded", "Vertical text dropped.");
  }
  const inset: { l: number; t: number; r: number; b: number } = { ...DEFAULT_INSET };
  for (const [side, local] of [
    ["l", "marL"],
    ["t", "marT"],
    ["r", "marR"],
    ["b", "marB"],
  ] as const) {
    const emu = intAttr(tcPr, local);
    if (emu === undefined) continue;
    const value = clamp(emuToPt(emu), LIMITS.spacing.min, LIMITS.spacing.max);
    if (value.clamped) {
      context.diagnostics.add("import/value-clamped", "Cell inset clamped.", {
        data: { field: `text.inset.${side}`, value: emuToPt(emu) },
      });
    }
    inset[side] = value.value;
  }
  if (
    Object.entries(inset).some(([k, v]) => DEFAULT_INSET[k as keyof typeof DEFAULT_INSET] !== v)
  ) {
    text.inset = inset;
  }
  const lstStyle = body === undefined ? undefined : child(body, NS.a, "lstStyle");
  const scope: TextScope = {
    context,
    levelSources: (level) => {
      const own = lstStyle === undefined ? undefined : child(lstStyle, NS.a, `lvl${level + 1}pPr`);
      return [
        ...(own === undefined ? [] : [own]),
        ...styleSources,
        ...context.textLevelSources(frame, level),
      ];
    },
    fontScale: 1,
    lineReduction: 0,
    styleColor: undefined,
  };
  for (const p of items) {
    await pace(scope);
    text.paragraphs.push(await readParagraph(p, scope));
  }
  return text;
}

/**
 * One paragraph or run read: one text body can fill a whole part, so the abort is also
 * observed inside it, through the import-wide work counter (05-import.md, "Конвейер").
 */
async function pace(scope: TextScope): Promise<void> {
  await scope.context.pace();
}

async function readParagraph(p: XmlNode, scope: TextScope): Promise<Paragraph> {
  const { context } = scope;
  const pPr = child(p, NS.a, "pPr");
  const lvl = clamp(intAttr(pPr, "lvl") ?? 0, LIMITS.listLevel.min, LIMITS.listLevel.max).value;
  const levelSources = scope.levelSources(lvl);
  const sources = pPr === undefined ? levelSources : [pPr, ...levelSources];
  const fromSources = (local: string) =>
    sources.map((s) => attr(s, local)).find((v) => v !== undefined);
  const childOf = (locals: readonly string[]) =>
    sources.map((s) => firstOf(s, NS.a, locals)).find((c) => c !== undefined);

  const runs = await readRuns(p, sources, scope);
  const paragraph: Paragraph = { runs };
  const align = ALIGN_VALUES.get(fromSources("algn") ?? "l") ?? "left";
  if (align !== "left") paragraph.align = align;
  if (["dist", "justLow", "thaiDist"].includes(fromSources("algn") ?? "")) {
    context.diagnostics.add("import/text-degraded", "Distributed alignment replaced by justify.");
  }

  const bullet = childOf(["buNone", "buChar", "buAutoNum", "buBlip"]);
  if (bullet !== undefined && !is(bullet, NS.a, "buNone")) {
    if (is(bullet, NS.a, "buAutoNum")) {
      paragraph.list = "number";
      if (attr(bullet, "type") !== LIST_AUTONUMBER.number) {
        context.diagnostics.add("import/text-degraded", "Numbering scheme replaced by 1.", {
          data: { scheme: attr(bullet, "type") ?? "" },
        });
      }
      if ((intAttr(bullet, "startAt") ?? 1) !== 1) {
        context.diagnostics.add("import/text-degraded", "Numbering start dropped.");
      }
    } else {
      paragraph.list = "bullet";
      if (!is(bullet, NS.a, "buChar") || attr(bullet, "char") !== TEXT_LAYOUT.BULLET_CHAR) {
        context.diagnostics.add("import/text-degraded", "Bullet replaced by the standard bullet.");
      }
    }
    if (lvl > 0) paragraph.level = lvl;
  } else if ((intAttr(pPr, "marL") ?? 0) !== 0 || (intAttr(pPr, "indent") ?? 0) !== 0) {
    context.diagnostics.add(
      "import/text-degraded",
      "Indent of a paragraph without a list dropped.",
    );
  }
  if (pPr !== undefined && child(pPr, NS.a, "tabLst") !== undefined) {
    context.diagnostics.add("import/text-degraded", "Tab stops dropped.");
  }

  const firstSize = runs[0]?.size ?? BUILT_IN.size;
  const lnSpc = childOf(["lnSpc"]);
  if (lnSpc !== undefined) {
    const pct = intAttr(child(lnSpc, NS.a, "spcPct"), "val");
    const pts = intAttr(child(lnSpc, NS.a, "spcPts"), "val");
    let factor =
      pct !== undefined
        ? pct / 100_000
        : pts !== undefined
          ? pts / 100 / (firstSize * TEXT_LAYOUT.LINE_HEIGHT)
          : 1;
    factor -= scope.lineReduction;
    setLineSpacing(paragraph, factor, context);
  } else if (scope.lineReduction > 0) {
    setLineSpacing(paragraph, 1 - scope.lineReduction, context);
  }
  for (const [field, local] of [
    ["spaceBefore", "spcBef"],
    ["spaceAfter", "spcAft"],
  ] as const) {
    const spacing = childOf([local]);
    if (spacing === undefined) continue;
    const pts = intAttr(child(spacing, NS.a, "spcPts"), "val");
    const pct = intAttr(child(spacing, NS.a, "spcPct"), "val");
    const raw =
      pts !== undefined
        ? pts / 100
        : pct !== undefined
          ? (pct / 100_000) * firstSize * TEXT_LAYOUT.LINE_HEIGHT
          : 0;
    const value = clamp(
      roundToStep(raw, PRECISION.hundredths),
      LIMITS.paragraphSpacing.min,
      LIMITS.paragraphSpacing.max,
    );
    if (value.clamped) {
      context.diagnostics.add("import/value-clamped", "Paragraph spacing clamped.", {
        data: { field, value: raw },
      });
    }
    if (value.value !== 0) paragraph[field] = value.value;
  }
  return paragraph;
}

function setLineSpacing(paragraph: Paragraph, factor: number, context: ImportContext): void {
  const raw = roundToStep(factor, PRECISION.hundredths);
  const value = clamp(raw, LIMITS.lineSpacing.min, LIMITS.lineSpacing.max);
  if (value.clamped) {
    context.diagnostics.add("import/value-clamped", "Line spacing clamped to the schema range.", {
      data: { field: "lineSpacing", value: raw },
    });
  }
  if (value.value !== 1) paragraph.lineSpacing = value.value;
}

async function readRuns(p: XmlNode, sources: readonly XmlNode[], scope: TextScope): Promise<Run[]> {
  const defaults = sources
    .map((s) => child(s, NS.a, "defRPr"))
    .filter((d): d is XmlNode => d !== undefined);
  const runs: Run[] = [];
  for (const item of elements(p)) {
    await pace(scope);
    if (is(item, NS.a, "r") || is(item, NS.a, "fld")) {
      const t = child(item, NS.a, "t");
      if (is(item, NS.a, "fld")) {
        scope.context.diagnostics.add(
          "import/field-dropped",
          "Field replaced by its cached text.",
          {
            data: { field: attr(item, "type") ?? "" },
          },
        );
      }
      runs.push(
        readRun(t === undefined ? "" : textContent(t), child(item, NS.a, "rPr"), defaults, scope),
      );
    } else if (is(item, NS.a, "br")) {
      runs.push(readRun("\n", child(item, NS.a, "rPr"), defaults, scope));
    }
  }
  if (runs.length === 0) runs.push(readRun("", child(p, NS.a, "endParaRPr"), defaults, scope));
  return runs;
}

const HLINK_COLOR: XmlNode = {
  name: "a:solidFill",
  attrs: { "xmlns:a": NS.a },
  children: [{ name: "a:schemeClr", attrs: { "xmlns:a": NS.a, val: "hlink" }, children: [] }],
};

function readRun(
  raw: string,
  rPr: XmlNode | undefined,
  defaults: readonly XmlNode[],
  scope: TextScope,
): Run {
  const { context } = scope;
  const sources = rPr === undefined ? defaults : [rPr, ...defaults];
  const fromSources = (local: string) =>
    sources.map((s) => attr(s, local)).find((v) => v !== undefined);

  const cleaned = cleanString(raw, STRING_RULES.runText);
  if (cleaned.clamped) {
    context.diagnostics.add("import/value-clamped", "Run text cut to the schema limits.", {
      data: { field: "text", length: raw.length, max: LIMITS.runTextLength },
    });
  }
  const run: Run = {
    text: cleaned.value,
    font: readFont(sources, context),
    size: readSize(fromSources("sz"), scope),
    color: readRunColor(sources, scope),
  };
  if (
    boolAttr(
      sources.find((s) => attr(s, "b") !== undefined),
      "b",
    ) === true
  )
    run.bold = true;
  if (
    boolAttr(
      sources.find((s) => attr(s, "i") !== undefined),
      "i",
    ) === true
  )
    run.italic = true;
  const u = fromSources("u") ?? "none";
  if (u !== "none") run.underline = true;
  if (u !== "none" && u !== "sng")
    context.diagnostics.add("import/text-degraded", "Underline style simplified.");
  const strike = fromSources("strike") ?? "noStrike";
  if (strike !== "noStrike") run.strike = true;
  if (strike === "dblStrike")
    context.diagnostics.add("import/text-degraded", "Double strike simplified.");
  if (
    (Number(fromSources("baseline") ?? "0") || 0) !== 0 ||
    (fromSources("cap") ?? "none") !== "none" ||
    (Number(fromSources("spc") ?? "0") || 0) !== 0 ||
    (rPr !== undefined &&
      (child(rPr, NS.a, "highlight") !== undefined || nonEmpty(child(rPr, NS.a, "effectLst"))))
  ) {
    context.diagnostics.add("import/text-degraded", "Unsupported text properties dropped.");
  }

  const hyperlink = rPr === undefined ? undefined : child(rPr, NS.a, "hlinkClick");
  if (hyperlink !== undefined) {
    const link: Link | undefined = context.link(hyperlink);
    if (link !== undefined) {
      run.link = link;
      if (!keepsRunColor(hyperlink)) {
        run.color = context.resolveColor(HLINK_COLOR)?.color ?? run.color;
        run.underline = true;
      }
    }
  }
  return run;
}

function nonEmpty(node: XmlNode | undefined): boolean {
  return node !== undefined && elements(node).length > 0;
}

/** `a:hlinkClick` with the `hlinkClr` extension set to `tx` keeps the run color. */
function keepsRunColor(hyperlink: XmlNode): boolean {
  const extLst = child(hyperlink, NS.a, "extLst");
  return (extLst === undefined ? [] : elements(extLst)).some((ext) =>
    elements(ext).some((c) => is(c, NS.hyperlinkColor, "hlinkClr") && attr(c, "val") === "tx"),
  );
}

function readFont(sources: readonly XmlNode[], context: ImportContext): string {
  const typeface = sources
    .map((s) => child(s, NS.a, "latin"))
    .map((latin) => (latin === undefined ? undefined : attr(latin, "typeface")))
    .find((face) => face !== undefined && face !== "");
  return context.resolveFont(typeface ?? "+mn-lt");
}

function readSize(sz: string | undefined, scope: TextScope): number {
  const centipoints = sz === undefined || !/^\d{1,9}$/.test(sz) ? undefined : Number(sz);
  const raw = roundToStep(
    ((centipoints ?? BUILT_IN.size * 100) / 100) * scope.fontScale,
    PRECISION.hundredths,
  );
  const size = clamp(raw, LIMITS.fontSize.min, LIMITS.fontSize.max);
  if (size.clamped) {
    scope.context.diagnostics.add(
      "import/value-clamped",
      "Font size clamped to the schema range.",
      {
        data: { field: "size", value: raw },
      },
    );
  }
  return size.value;
}

function readRunColor(sources: readonly XmlNode[], scope: TextScope): string {
  const { context } = scope;
  for (const source of sources) {
    const fill = fillElement(source);
    if (fill === undefined) continue;
    const choice = readFill(fill, (parent) => context.resolveColor(parent));
    if (
      (choice.kind === "solid" || choice.kind === "gradient" || choice.kind === "pattern") &&
      choice.color !== undefined
    ) {
      if (choice.kind !== "solid" || choice.color.opacity < 1) {
        context.diagnostics.add("import/text-degraded", "Text fill simplified to an opaque color.");
      }
      return choice.color.color;
    }
    context.diagnostics.add("import/text-degraded", `Text fill ${localName(fill.name)} ignored.`);
  }
  const styled =
    scope.styleColor === undefined ? undefined : context.resolveColor(scope.styleColor);
  return styled?.color ?? BUILT_IN.color;
}
