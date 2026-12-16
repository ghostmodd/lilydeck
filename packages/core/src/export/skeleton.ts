/**
 * Package skeleton (06-export.md, "Каркас пакета", "Статические части"): document
 * properties, presentation, theme, master, the single layout `lilydeck` and the notes
 * master. Built with the internal/xml writer; child order follows the ECMA-376 schemas.
 * Only the presentation (slide list, size) and the layout (number of body placeholders)
 * depend on the deck.
 */
import { ptToEmu } from "../internal/units.ts";
import { el, text, xmlDocument, type XmlContent, type XmlFragment } from "../internal/xml/index.ts";
import type { Size } from "../schema/common.ts";
import { NOTES_SIZE, NS, PRESENTATION_NAMESPACES } from "./ooxml.ts";

const APPLICATION = "lilydeck";
const LAYOUT_NAME = "lilydeck";
const THEME_FONT = "Arial";

/** Theme colors (06-export.md, "Статические части"); accents of the default template (03-template.md, "Тема"). */
const THEME_COLORS = [
  ["a:dk1", "000000"],
  ["a:lt1", "FFFFFF"],
  ["a:dk2", "1F2933"],
  ["a:lt2", "F5F7FA"],
  ["a:accent1", "2563EB"],
  ["a:accent2", "F59E0B"],
  ["a:accent3", "10B981"],
  ["a:accent4", "EF4444"],
  ["a:accent5", "8B5CF6"],
  ["a:accent6", "14B8A6"],
  ["a:hlink", "1D4ED8"],
  ["a:folHlink", "6D28D9"],
] as const;

/** `p:sldMasterId/@id` and `p:sldLayoutId/@id` live in one range starting at 2^31. */
const MASTER_ID = 2_147_483_648;
const LAYOUT_ID = MASTER_ID + 1;
/** First `p:sldId/@id`; the schema requires 256 or more. */
const FIRST_SLIDE_ID = 256;

/**
 * Frames of the master placeholders: title and body of the default template on a
 * 960×540 slide (03-template.md, "Макеты"). They only matter to a person who adds a
 * slide in PowerPoint; slide placeholders always carry their own frame.
 */
const MASTER_FRAMES = {
  title: { x: 48, y: 40, w: 864, h: 64 },
  body: { x: 48, y: 124, w: 864, h: 368 },
} as const;

/** Notes page frames of the slide image and the notes text, EMU. */
const NOTES_FRAMES = {
  slideImage: { x: 685_800, y: 1_143_000, w: 5_486_400, h: 3_086_100 },
  body: { x: 685_800, y: 4_400_550, w: 5_486_400, h: 3_600_450 },
} as const;

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------- document properties

export function corePropertiesPart(timestamp: string, title: string | undefined): XmlFragment {
  const time = (name: "dcterms:created" | "dcterms:modified") =>
    el(name, { "xsi:type": "dcterms:W3CDTF" }, [text(timestamp)]);
  return xmlDocument(
    el(
      "cp:coreProperties",
      {
        "xmlns:cp": NS.coreProperties,
        "xmlns:dc": NS.dc,
        "xmlns:dcterms": NS.dcterms,
        "xmlns:dcmitype": NS.dcmitype,
        "xmlns:xsi": NS.xsi,
      },
      [
        title !== undefined && el("dc:title", {}, [text(title)]),
        el("dc:creator", {}, [text(APPLICATION)]),
        el("cp:lastModifiedBy", {}, [text(APPLICATION)]),
        time("dcterms:created"),
        time("dcterms:modified"),
      ],
    ),
  );
}

export function appPropertiesPart(): XmlFragment {
  return xmlDocument(
    el("Properties", { xmlns: NS.extendedProperties }, [
      el("Application", {}, [text(APPLICATION)]),
    ]),
  );
}

// ---------------------------------------------------------------- presentation

export interface PresentationRefs {
  readonly master: string;
  readonly slides: readonly string[];
  readonly notesMaster: string | undefined;
}

/** `p:presentation`: master, notes master, slide list, slide size, notes size. */
export function presentationPart(size: Size, refs: PresentationRefs): XmlFragment {
  return xmlDocument(
    el("p:presentation", { ...PRESENTATION_NAMESPACES }, [
      el("p:sldMasterIdLst", {}, [el("p:sldMasterId", { id: MASTER_ID, "r:id": refs.master })]),
      refs.notesMaster !== undefined &&
        el("p:notesMasterIdLst", {}, [el("p:notesMasterId", { "r:id": refs.notesMaster })]),
      refs.slides.length > 0 &&
        el(
          "p:sldIdLst",
          {},
          refs.slides.map((rid, i) => el("p:sldId", { id: FIRST_SLIDE_ID + i, "r:id": rid })),
        ),
      el("p:sldSz", { cx: ptToEmu(size.w), cy: ptToEmu(size.h) }),
      el("p:notesSz", { cx: NOTES_SIZE.cx, cy: NOTES_SIZE.cy }),
    ]),
  );
}

// ---------------------------------------------------------------- theme

const schemeColor = (val: string) => el("a:schemeClr", { val });
const placeholderColorFill = () => el("a:solidFill", {}, [schemeColor("phClr")]);
const times = <T>(n: number, make: () => T): T[] => Array.from({ length: n }, make);

function themeFont(name: "a:majorFont" | "a:minorFont"): XmlFragment {
  return el(name, {}, [
    el("a:latin", { typeface: THEME_FONT }),
    el("a:ea", { typeface: "" }),
    el("a:cs", { typeface: "" }),
  ]);
}

/** The static theme (`theme1.xml`, and `theme2.xml` of the notes master). */
export function themePart(): XmlFragment {
  return xmlDocument(
    el("a:theme", { "xmlns:a": NS.a, name: APPLICATION }, [
      el("a:themeElements", {}, [
        el(
          "a:clrScheme",
          { name: APPLICATION },
          THEME_COLORS.map(([name, val]) => el(name, {}, [el("a:srgbClr", { val })])),
        ),
        el("a:fontScheme", { name: APPLICATION }, [
          themeFont("a:majorFont"),
          themeFont("a:minorFont"),
        ]),
        el("a:fmtScheme", { name: APPLICATION }, [
          // Each list needs at least three entries (CT_StyleMatrix).
          el("a:fillStyleLst", {}, times(3, placeholderColorFill)),
          el(
            "a:lnStyleLst",
            {},
            [6350, 12700, 19050].map((w) =>
              el("a:ln", { w }, [placeholderColorFill(), el("a:prstDash", { val: "solid" })]),
            ),
          ),
          el(
            "a:effectStyleLst",
            {},
            times(3, () => el("a:effectStyle", {}, [el("a:effectLst")])),
          ),
          el("a:bgFillStyleLst", {}, times(3, placeholderColorFill)),
        ]),
      ]),
      el("a:objectDefaults"),
      el("a:extraClrSchemeLst"),
    ]),
  );
}

// ---------------------------------------------------------------- masters and layout

const emuFrame = (frame: Frame): Frame => ({
  x: ptToEmu(frame.x),
  y: ptToEmu(frame.y),
  w: ptToEmu(frame.w),
  h: ptToEmu(frame.h),
});

/** `p:spTree` with the root group properties (id 1) followed by `shapes`. */
export function shapeTree(shapes: readonly XmlContent[]): XmlFragment {
  const zero = { x: 0, y: 0 };
  const none = { cx: 0, cy: 0 };
  return el("p:spTree", {}, [
    el("p:nvGrpSpPr", {}, [el("p:cNvPr", { id: 1, name: "" }), el("p:cNvGrpSpPr"), el("p:nvPr")]),
    el("p:grpSpPr", {}, [
      el("a:xfrm", {}, [
        el("a:off", zero),
        el("a:ext", none),
        el("a:chOff", zero),
        el("a:chExt", none),
      ]),
    ]),
    ...shapes,
  ]);
}

interface PlaceholderShape {
  id: number;
  name: string;
  type: string;
  idx?: number;
  /** Frame in EMU; without it the placeholder inherits the frame. */
  frame?: Frame;
  /** Master placeholders carry an empty text body. */
  withText?: boolean;
}

/** A placeholder `p:sp` of a master, layout or notes slide. */
export function placeholderShape(
  shape: PlaceholderShape,
  body: readonly XmlContent[] = [],
): XmlFragment {
  const frame = shape.frame;
  return el("p:sp", {}, [
    el("p:nvSpPr", {}, [
      el("p:cNvPr", { id: shape.id, name: shape.name }),
      el("p:cNvSpPr", {}, [el("a:spLocks", { noGrp: 1 })]),
      el("p:nvPr", {}, [el("p:ph", { type: shape.type, idx: shape.idx })]),
    ]),
    el("p:spPr", {}, [
      frame !== undefined &&
        el("a:xfrm", {}, [
          el("a:off", { x: frame.x, y: frame.y }),
          el("a:ext", { cx: frame.w, cy: frame.h }),
        ]),
    ]),
    (shape.withText === true || body.length > 0) &&
      el("p:txBody", {}, [
        el("a:bodyPr"),
        el("a:lstStyle"),
        ...(body.length > 0 ? body : [el("a:p")]),
      ]),
  ]);
}

const background = () => el("p:bg", {}, [el("p:bgRef", { idx: 1001 }, [schemeColor("bg1")])]);

const COLOR_MAP = {
  bg1: "lt1",
  tx1: "dk1",
  bg2: "lt2",
  tx2: "dk2",
  accent1: "accent1",
  accent2: "accent2",
  accent3: "accent3",
  accent4: "accent4",
  accent5: "accent5",
  accent6: "accent6",
  hlink: "hlink",
  folHlink: "folHlink",
} as const;

/** `a:defRPr` of a master text style: theme font and text color. */
function defaultRunProperties(size: number, font: "major" | "minor"): XmlFragment {
  const ref = font === "major" ? "+mj" : "+mn";
  return el("a:defRPr", { sz: size }, [
    el("a:solidFill", {}, [schemeColor("tx1")]),
    el("a:latin", { typeface: `${ref}-lt` }),
    el("a:ea", { typeface: `${ref}-ea` }),
    el("a:cs", { typeface: `${ref}-cs` }),
  ]);
}

/** The static slide master with title and body placeholders. */
export function slideMasterPart(layoutRid: string): XmlFragment {
  return xmlDocument(
    el("p:sldMaster", { ...PRESENTATION_NAMESPACES }, [
      el("p:cSld", {}, [
        background(),
        shapeTree([
          placeholderShape({
            id: 2,
            name: "Title",
            type: "title",
            frame: emuFrame(MASTER_FRAMES.title),
            withText: true,
          }),
          placeholderShape({
            id: 3,
            name: "Body",
            type: "body",
            idx: 1,
            frame: emuFrame(MASTER_FRAMES.body),
            withText: true,
          }),
        ]),
      ]),
      el("p:clrMap", COLOR_MAP),
      el("p:sldLayoutIdLst", {}, [el("p:sldLayoutId", { id: LAYOUT_ID, "r:id": layoutRid })]),
      el("p:txStyles", {}, [
        el("p:titleStyle", {}, [el("a:lvl1pPr", {}, [defaultRunProperties(3000, "major")])]),
        el("p:bodyStyle", {}, [el("a:lvl1pPr", {}, [defaultRunProperties(2000, "minor")])]),
        el("p:otherStyle", {}, [el("a:lvl1pPr", {}, [defaultRunProperties(1800, "minor")])]),
      ]),
    ]),
  );
}

/** The single layout `lilydeck`: a title placeholder and `bodies` body placeholders with idx 1…K. */
export function slideLayoutPart(bodies: number): XmlFragment {
  return xmlDocument(
    el("p:sldLayout", { ...PRESENTATION_NAMESPACES, preserve: 1 }, [
      el("p:cSld", { name: LAYOUT_NAME }, [
        shapeTree([
          placeholderShape({ id: 2, name: "Title", type: "title" }),
          ...Array.from({ length: bodies }, (_, i) =>
            placeholderShape({ id: 3 + i, name: `Body ${i + 1}`, type: "body", idx: i + 1 }),
          ),
        ]),
      ]),
      el("p:clrMapOvr", {}, [el("a:masterClrMapping")]),
    ]),
  );
}

/** Placeholders of a notes page; the notes slide fills `body` with text. */
export const NOTES_PLACEHOLDERS = {
  slideImage: { id: 2, name: "Slide Image", type: "sldImg" },
  body: { id: 3, name: "Notes", type: "body", idx: 1 },
} as const;

/** The static notes master. */
export function notesMasterPart(): XmlFragment {
  return xmlDocument(
    el("p:notesMaster", { ...PRESENTATION_NAMESPACES }, [
      el("p:cSld", {}, [
        background(),
        shapeTree([
          placeholderShape({ ...NOTES_PLACEHOLDERS.slideImage, frame: NOTES_FRAMES.slideImage }),
          placeholderShape({
            ...NOTES_PLACEHOLDERS.body,
            frame: NOTES_FRAMES.body,
            withText: true,
          }),
        ]),
      ]),
      el("p:clrMap", COLOR_MAP),
    ]),
  );
}
