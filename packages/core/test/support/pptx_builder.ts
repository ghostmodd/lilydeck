/**
 * Builder of hand-made pptx files for import tests (11-testing.md, "Тестовые данные"):
 * OOXML parts are written as strings and packed with the library's own `writeZip`.
 * Nothing is stored in the repository; every case shows how its file is made.
 */
import type { AssetStore } from "../../src/assets/types.ts";
import type { Diagnostic } from "../../src/diagnostics/types.ts";
import { importPptx, type ImportOptions } from "../../src/import/index.ts";
import { writeZip, type ZipWriteEntry } from "../../src/internal/zip/index.ts";
import type { Deck } from "../../src/schema/deck.ts";

export const EMU = 12_700;
const encoder = new TextEncoder();

const NAMESPACES =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const CT = "application/vnd.openxmlformats-officedocument.presentationml.";

export const REL_TYPES = {
  officeDocument: `${REL}officeDocument`,
  slide: `${REL}slide`,
  slideLayout: `${REL}slideLayout`,
  slideMaster: `${REL}slideMaster`,
  theme: `${REL}theme`,
  notesSlide: `${REL}notesSlide`,
  image: `${REL}image`,
  hyperlink: `${REL}hyperlink`,
  chart: `${REL}chart`,
  oleObject: `${REL}oleObject`,
  font: `${REL}font`,
  video: `${REL}video`,
  vbaProject: "http://schemas.microsoft.com/office/2006/relationships/vbaProject",
} as const;

export const MAIN_TYPES = {
  pptx: `${CT}presentation.main+xml`,
  ppsx: `${CT}slideshow.main+xml`,
  pptm: "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
  potx: `${CT}template.main+xml`,
} as const;

export interface Rel {
  readonly id: string;
  /** Full type URI or a key of `REL_TYPES`. */
  readonly type: string;
  readonly target: string;
  readonly external?: boolean;
}

export interface SlideSpec {
  /** Inner XML of `p:spTree` after the group properties. */
  readonly tree?: string;
  readonly rels?: readonly Rel[];
  /** Attributes of `p:sld` (`show="0"`, `showMasterSp="0"`). */
  readonly attrs?: string;
  /** `p:cSld/@name`. */
  readonly name?: string;
  /** `p:bg` element. */
  readonly bg?: string;
  /** XML after `p:cSld` (`p:clrMapOvr`, `p:transition`, `p:timing`). */
  readonly after?: string;
  /** Notes text; one `a:p` per line. */
  readonly notes?: string;
  /** Override of the layout relationship target; `null` omits it. */
  readonly layoutTarget?: string | null;
  /** Leave the slide part out of the archive (its relationship stays). */
  readonly omitPart?: boolean;
}

export interface PptxSpec {
  readonly slides: readonly SlideSpec[];
  /** Slide size in points. */
  readonly size?: readonly [number, number];
  readonly layout?: {
    tree?: string;
    attrs?: string;
    bg?: string;
    after?: string;
    rels?: readonly Rel[];
  };
  readonly master?: {
    tree?: string;
    txStyles?: string;
    bg?: string;
    clrMap?: string;
    rels?: readonly Rel[];
  };
  /** Inner XML of `a:themeElements`; `null` omits the theme. */
  readonly themeElements?: string | null;
  /** Inner XML of `p:defaultTextStyle`. */
  readonly defaultTextStyle?: string;
  readonly presentationRels?: readonly Rel[];
  /** XML inside `p:presentation` after `p:sldSz` (e.g. `p:embeddedFontLst`). */
  readonly presentationExtra?: string;
  readonly mainType?: string;
  /** Extra parts: media, VBA, OLE binaries. A generated part with the same name is replaced. */
  readonly parts?: readonly { name: string; data: Uint8Array | string; contentType?: string }[];
  /** Replace the generated `_rels/.rels`. */
  readonly packageRels?: string;
}

export function pt(value: number): number {
  return Math.round(value * EMU);
}

function relsXml(rels: readonly Rel[]): string {
  const items = rels
    .map((r) => {
      const type = (REL_TYPES as Record<string, string>)[r.type] ?? r.type;
      const mode = r.external === true ? ' TargetMode="External"' : "";
      return `<Relationship Id="${r.id}" Type="${type}" Target="${escapeAttr(r.target)}"${mode}/>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`;
}

export function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}

export function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const TREE_HEADER =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';

function cSld(tree: string, bg = "", name?: string): string {
  const nameAttr = name === undefined ? "" : ` name="${escapeAttr(name)}"`;
  return `<p:cSld${nameAttr}>${bg}<p:spTree>${TREE_HEADER}${tree}</p:spTree></p:cSld>`;
}

/** Theme elements close to the Office theme: scheme colors, fonts, style matrix. */
export const DEFAULT_THEME_ELEMENTS =
  '<a:clrScheme name="Test">' +
  '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>' +
  '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
  '<a:dk2><a:srgbClr val="1F2933"/></a:dk2><a:lt2><a:srgbClr val="F5F7FA"/></a:lt2>' +
  '<a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2>' +
  '<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4>' +
  '<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6>' +
  '<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink>' +
  "</a:clrScheme>" +
  '<a:fontScheme name="Test"><a:majorFont><a:latin typeface="Georgia"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>' +
  '<a:minorFont><a:latin typeface="Verdana"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
  '<a:fmtScheme name="Test">' +
  '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
  '<a:gradFill><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="50000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"/></a:gs></a:gsLst></a:gradFill>' +
  '<a:solidFill><a:schemeClr val="phClr"><a:shade val="50000"/></a:schemeClr></a:solidFill></a:fillStyleLst>' +
  '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' +
  '<a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' +
  '<a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
  "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle>" +
  '<a:effectStyle><a:effectLst><a:outerShdw blurRad="57150" dist="19050" dir="5400000"><a:srgbClr val="000000"/></a:outerShdw></a:effectLst></a:effectStyle></a:effectStyleLst>' +
  '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>' +
  "</a:fmtScheme>";

const DEFAULT_CLR_MAP =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

/** Builds the package. Every part is UTF-8 XML except the given binary parts. */
export function buildPptx(spec: PptxSpec): Uint8Array {
  const entries: ZipWriteEntry[] = [];
  const add = (name: string, data: Uint8Array | string, compress = true) =>
    entries.push({ name, data: typeof data === "string" ? encoder.encode(data) : data, compress });
  const overrides: [string, string][] = [];
  const [w, h] = spec.size ?? [960, 540];

  overrides.push(["/ppt/presentation.xml", spec.mainType ?? MAIN_TYPES.pptx]);
  add(
    "_rels/.rels",
    spec.packageRels ??
      relsXml([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }]),
  );
  const slideIds = spec.slides
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`)
    .join("");
  add(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:presentation ${NAMESPACES}>` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst>' +
      (spec.slides.length > 0 ? `<p:sldIdLst>${slideIds}</p:sldIdLst>` : "") +
      `<p:sldSz cx="${pt(w)}" cy="${pt(h)}"/><p:notesSz cx="6858000" cy="9144000"/>` +
      (spec.presentationExtra ?? "") +
      (spec.defaultTextStyle === undefined
        ? ""
        : `<p:defaultTextStyle>${spec.defaultTextStyle}</p:defaultTextStyle>`) +
      "</p:presentation>",
  );
  add(
    "ppt/_rels/presentation.xml.rels",
    relsXml([
      { id: "rIdM", type: "slideMaster", target: "slideMasters/slideMaster1.xml" },
      ...spec.slides.map((_, i) => ({
        id: `rIdS${i + 1}`,
        type: "slide",
        target: `slides/slide${i + 1}.xml`,
      })),
      ...(spec.presentationRels ?? []),
    ]),
  );

  const master = spec.master ?? {};
  overrides.push(["/ppt/slideMasters/slideMaster1.xml", `${CT}slideMaster+xml`]);
  add(
    "ppt/slideMasters/slideMaster1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster ${NAMESPACES}>${cSld(master.tree ?? "", master.bg ?? "")}` +
      `${master.clrMap ?? DEFAULT_CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdL"/></p:sldLayoutIdLst>` +
      (master.txStyles === undefined ? "" : `<p:txStyles>${master.txStyles}</p:txStyles>`) +
      "</p:sldMaster>",
  );
  add(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    relsXml([
      { id: "rIdL", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
      ...(spec.themeElements === null
        ? []
        : [{ id: "rIdT", type: "theme", target: "../theme/theme1.xml" }]),
      ...(master.rels ?? []),
    ]),
  );
  const layout = spec.layout ?? {};
  overrides.push(["/ppt/slideLayouts/slideLayout1.xml", `${CT}slideLayout+xml`]);
  add(
    "ppt/slideLayouts/slideLayout1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NAMESPACES} ${layout.attrs ?? ""}>${cSld(layout.tree ?? "", layout.bg ?? "")}${layout.after ?? ""}</p:sldLayout>`,
  );
  add(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    relsXml([
      { id: "rIdM", type: "slideMaster", target: "../slideMasters/slideMaster1.xml" },
      ...(layout.rels ?? []),
    ]),
  );
  if (spec.themeElements !== null) {
    overrides.push([
      "/ppt/theme/theme1.xml",
      "application/vnd.openxmlformats-officedocument.theme+xml",
    ]);
    add(
      "ppt/theme/theme1.xml",
      `<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Test"><a:themeElements>${spec.themeElements ?? DEFAULT_THEME_ELEMENTS}</a:themeElements></a:theme>`,
    );
  }

  spec.slides.forEach((slide, i) => {
    const n = i + 1;
    if (slide.omitPart === true) return;
    overrides.push([`/ppt/slides/slide${n}.xml`, `${CT}slide+xml`]);
    add(
      `ppt/slides/slide${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?><p:sld ${NAMESPACES} ${slide.attrs ?? ""}>${cSld(slide.tree ?? "", slide.bg ?? "", slide.name)}${slide.after ?? ""}</p:sld>`,
    );
    const rels: Rel[] = [];
    if (slide.layoutTarget !== null) {
      rels.push({
        id: "rIdLayout",
        type: "slideLayout",
        target: slide.layoutTarget ?? "../slideLayouts/slideLayout1.xml",
      });
    }
    if (slide.notes !== undefined) {
      rels.push({
        id: "rIdNotes",
        type: "notesSlide",
        target: `../notesSlides/notesSlide${n}.xml`,
      });
      overrides.push([`/ppt/notesSlides/notesSlide${n}.xml`, `${CT}notesSlide+xml`]);
      const paragraphs = slide.notes
        .split("\n")
        .map(
          (line) => `<a:p>${line === "" ? "" : `<a:r><a:t>${escapeText(line)}</a:t></a:r>`}</a:p>`,
        )
        .join("");
      add(
        `ppt/notesSlides/notesSlide${n}.xml`,
        `<?xml version="1.0" encoding="UTF-8"?><p:notes ${NAMESPACES}>${cSld(
          '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>' +
            `<p:txBody><a:bodyPr/>${paragraphs}</p:txBody></p:sp>`,
        )}</p:notes>`,
      );
    }
    rels.push(...(slide.rels ?? []));
    add(`ppt/slides/_rels/slide${n}.xml.rels`, relsXml(rels));
  });

  for (const part of spec.parts ?? []) {
    if (entries.some((e) => e.name === part.name)) continue;
    add(part.name, part.data, typeof part.data === "string");
    if (part.contentType !== undefined) overrides.push([`/${part.name}`, part.contentType]);
  }

  const types =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>' +
    overrides
      .map(([name, type]) => `<Override PartName="${name}" ContentType="${type}"/>`)
      .join("") +
    "</Types>";
  add("[Content_Types].xml", types);
  // A part in `spec.parts` with the name of a generated part replaces it.
  const byName = new Map(entries.map((e) => [e.name, e]));
  for (const part of spec.parts ?? []) {
    const replaced = byName.get(part.name);
    if (replaced !== undefined)
      byName.set(part.name, {
        ...replaced,
        data: typeof part.data === "string" ? encoder.encode(part.data) : part.data,
      });
  }
  return writeZip(
    [...new Set(entries.map((e) => e.name))].map((name) => byName.get(name) as ZipWriteEntry),
  );
}

// ---------------------------------------------------------------------------------------
// Shape tree pieces

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  flipH?: boolean;
  flipV?: boolean;
}

export function xfrm(box: Box, tag = "a:xfrm", extra = ""): string {
  const rot = box.rot === undefined ? "" : ` rot="${Math.round(box.rot * 60_000)}"`;
  const flips = `${box.flipH === true ? ' flipH="1"' : ""}${box.flipV === true ? ' flipV="1"' : ""}`;
  return `<${tag}${rot}${flips}><a:off x="${pt(box.x)}" y="${pt(box.y)}"/><a:ext cx="${pt(box.w)}" cy="${pt(box.h)}"/>${extra}</${tag}>`;
}

export interface ShapeSpec {
  readonly id?: number;
  readonly name?: string;
  /** `p:ph` element. */
  readonly ph?: string;
  /** `undefined`: a 100×50 box at (10, 20); `null`: no transform. */
  readonly box?: Box | null;
  /** `p:spPr` content after the transform; default `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`. */
  readonly spPr?: string;
  readonly style?: string;
  /** `p:txBody` content (`a:bodyPr`, paragraphs); `null` omits the body. */
  readonly txBody?: string | null;
  /** `p:cNvPr` children (e.g. `a:hlinkClick`) and attributes. */
  readonly cNvPr?: { attrs?: string; children?: string };
  /** Element name: `p:sp` (default) or `p:cxnSp`. */
  readonly tag?: "p:sp" | "p:cxnSp";
}

const DEFAULT_BOX: Box = { x: 10, y: 20, w: 100, h: 50 };
export const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';

export function sp(spec: ShapeSpec = {}): string {
  const tag = spec.tag ?? "p:sp";
  const nvTag = tag === "p:sp" ? "p:nvSpPr" : "p:nvCxnSpPr";
  const cTag = tag === "p:sp" ? "<p:cNvSpPr/>" : "<p:cNvCxnSpPr/>";
  const name = spec.name ?? `Shape ${spec.id ?? 2}`;
  const box = spec.box === undefined ? DEFAULT_BOX : spec.box;
  const props = `<p:cNvPr id="${spec.id ?? 2}" name="${escapeAttr(name)}" ${spec.cNvPr?.attrs ?? ""}>${spec.cNvPr?.children ?? ""}</p:cNvPr>`;
  const body =
    spec.txBody === undefined || spec.txBody === null ? "" : `<p:txBody>${spec.txBody}</p:txBody>`;
  return (
    `<${tag}><${nvTag}>${props}${cTag}<p:nvPr>${spec.ph ?? ""}</p:nvPr></${nvTag}>` +
    `<p:spPr>${box === null ? "" : xfrm(box)}${spec.spPr ?? RECT}</p:spPr>${spec.style ?? ""}${body}</${tag}>`
  );
}

/** A text body: `bodyPr` attributes and inner XML, then paragraphs. */
export function txBody(paragraphs: string, bodyPr = "<a:bodyPr/>"): string {
  return `${bodyPr}<a:lstStyle/>${paragraphs}`;
}

/** A run with `rPr` attributes and children. */
export function run(text: string, rPrAttrs = "", rPrChildren = ""): string {
  return `<a:r><a:rPr lang="en-US" ${rPrAttrs}>${rPrChildren}</a:rPr><a:t>${escapeText(text)}</a:t></a:r>`;
}

export function para(content: string, pPr = ""): string {
  return `<a:p>${pPr}${content}</a:p>`;
}

export function solid(hex: string, modifiers = ""): string {
  return `<a:solidFill><a:srgbClr val="${hex}">${modifiers}</a:srgbClr></a:solidFill>`;
}

export function scheme(name: string, modifiers = ""): string {
  return `<a:solidFill><a:schemeClr val="${name}">${modifiers}</a:schemeClr></a:solidFill>`;
}

export interface PicSpec {
  readonly id?: number;
  readonly name?: string;
  readonly descr?: string;
  readonly embed?: string;
  readonly link?: string;
  readonly box?: Box | null;
  /** `a:blip` children. */
  readonly blip?: string;
  /** `a:blipFill` children after the blip (default `<a:stretch><a:fillRect/></a:stretch>`). */
  readonly fill?: string;
  /** `p:spPr` content after the transform. */
  readonly spPr?: string;
  readonly nvPr?: string;
  readonly cNvPrChildren?: string;
}

export function pic(spec: PicSpec = {}): string {
  const box = spec.box === undefined ? DEFAULT_BOX : spec.box;
  const descr = spec.descr === undefined ? "" : ` descr="${escapeAttr(spec.descr)}"`;
  const embed = spec.embed === undefined ? "" : ` r:embed="${spec.embed}"`;
  const link = spec.link === undefined ? "" : ` r:link="${spec.link}"`;
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${spec.id ?? 3}" name="${escapeAttr(spec.name ?? "Picture")}"${descr}>${spec.cNvPrChildren ?? ""}</p:cNvPr>` +
    `<p:cNvPicPr/><p:nvPr>${spec.nvPr ?? ""}</p:nvPr></p:nvPicPr>` +
    `<p:blipFill><a:blip${embed}${link}>${spec.blip ?? ""}</a:blip>${spec.fill ?? "<a:stretch><a:fillRect/></a:stretch>"}</p:blipFill>` +
    `<p:spPr>${box === null ? "" : xfrm(box)}${spec.spPr ?? RECT}</p:spPr></p:pic>`
  );
}

export interface GroupSpec {
  readonly box: Box;
  readonly child: { x: number; y: number; w: number; h: number };
}

export function grpSp(spec: GroupSpec, content: string): string {
  const ch = `<a:chOff x="${pt(spec.child.x)}" y="${pt(spec.child.y)}"/><a:chExt cx="${pt(spec.child.w)}" cy="${pt(spec.child.h)}"/>`;
  return (
    '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="10" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    `<p:grpSpPr>${xfrm(spec.box, "a:xfrm", ch)}</p:grpSpPr>${content}</p:grpSp>`
  );
}

export function graphicFrame(uri: string, inner = "", id = 4): string {
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Frame"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `${xfrm(DEFAULT_BOX, "p:xfrm")}<a:graphic><a:graphicData uri="${uri}">${inner}</a:graphicData></a:graphic></p:graphicFrame>`
  );
}

// ---------------------------------------------------------------------------------------
// Running the importer on a built package

export interface Imported {
  readonly deck: Deck;
  readonly store: AssetStore;
  readonly diagnostics: Diagnostic[];
  /** `code path` of every diagnostic. */
  readonly codes: string[];
}

/** Imports `bytes` and fails the test (by throwing) if the import failed. */
export async function importOk(bytes: Uint8Array, options?: ImportOptions): Promise<Imported> {
  const result = await importPptx(bytes, options);
  if (!result.ok) throw new Error(`import failed: ${JSON.stringify(result.diagnostics)}`);
  const { deck, store } = result.value;
  return { deck, store, diagnostics: result.diagnostics, codes: result.diagnostics.map(codeOf) };
}

/** Error codes of a failed import; throws if it succeeded. */
export async function importError(bytes: Uint8Array, options?: ImportOptions): Promise<string[]> {
  const result = await importPptx(bytes, options);
  if (result.ok) throw new Error("import unexpectedly succeeded");
  return result.diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
}

export function codeOf(d: Diagnostic): string {
  return d.path === undefined ? d.code : `${d.code} ${d.path}`;
}

/** One slide with `tree`, imported; returns its elements and the diagnostics. */
export async function importTree(
  tree: string,
  extra: Partial<PptxSpec> & { slide?: Partial<SlideSpec> } = {},
) {
  const { slide, ...spec } = extra;
  const imported = await importOk(buildPptx({ ...spec, slides: [{ tree, ...slide }] }));
  return { ...imported, elements: imported.deck.slides[0]?.elements ?? [] };
}
