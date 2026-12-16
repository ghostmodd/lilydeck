/**
 * OOXML vocabulary shared by import and export (ECMA-376, transitional): namespaces,
 * relationship types, content types, hyperlink markers and the `lilydeck:` object name.
 * The only place these strings live in core; both entry points use them from here.
 */

/** Namespace URIs. Readers match these, never prefixes. */
export const NS = {
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  /** DrawingML charts: the chart part and the `c:chart` reference of a graphic frame. */
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  /** SpreadsheetML: the workbook embedded in a chart (decisions.md I130). */
  spreadsheet: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  p14: "http://schemas.microsoft.com/office/powerpoint/2010/main",
  /** `a:hlinkClick/a:extLst/a:ext/ahyp:hlinkClr` (features/shape.md, "Текст"; decisions.md V3). */
  hyperlinkColor: "http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor",
  contentTypes: "http://schemas.openxmlformats.org/package/2006/content-types",
  relationships: "http://schemas.openxmlformats.org/package/2006/relationships",
  coreProperties: "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
  extendedProperties: "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties",
  dc: "http://purl.org/dc/elements/1.1/",
  dcterms: "http://purl.org/dc/terms/",
  dcmitype: "http://purl.org/dc/dcmitype/",
  xsi: "http://www.w3.org/2001/XMLSchema-instance",
} as const;

/** Strict OOXML markers; import rejects such packages (05-import.md, "Пакет"). */
export const STRICT = {
  officeDocument: "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
  presentation: "http://purl.oclc.org/ooxml/presentationml/main",
} as const;

/** `a:graphicData/@uri` values. */
export const GRAPHIC_DATA = {
  table: "http://schemas.openxmlformats.org/drawingml/2006/table",
  chart: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  diagram: "http://schemas.openxmlformats.org/drawingml/2006/diagram",
  ole: "http://schemas.openxmlformats.org/presentationml/2006/ole",
} as const;

const REL = `${NS.r}/`;
const MS_2006 = "http://schemas.microsoft.com/office/2006/relationships/";
const MS_2007 = "http://schemas.microsoft.com/office/2007/relationships/";

/** Relationship types (`Relationship/@Type`). */
export const RELATIONSHIP_TYPE = {
  officeDocument: `${REL}officeDocument`,
  coreProperties: `${NS.relationships}/metadata/core-properties`,
  extendedProperties: `${REL}extended-properties`,
  slide: `${REL}slide`,
  slideLayout: `${REL}slideLayout`,
  slideMaster: `${REL}slideMaster`,
  notesMaster: `${REL}notesMaster`,
  notesSlide: `${REL}notesSlide`,
  theme: `${REL}theme`,
  tableStyles: `${REL}tableStyles`,
  image: `${REL}image`,
  chart: `${REL}chart`,
  hyperlink: `${REL}hyperlink`,
  oleObject: `${REL}oleObject`,
  package: `${REL}package`,
  worksheet: `${REL}worksheet`,
  control: `${REL}control`,
  font: `${REL}font`,
  video: `${REL}video`,
  audio: `${REL}audio`,
  vbaProject: `${MS_2006}vbaProject`,
  activeXControlBinary: `${MS_2006}activeXControlBinary`,
  media: `${MS_2007}media`,
} as const;

const OFFICE = "application/vnd.openxmlformats-officedocument";

/** Content types (`[Content_Types].xml`). */
export const CONTENT_TYPE = {
  relationships: "application/vnd.openxmlformats-package.relationships+xml",
  xml: "application/xml",
  coreProperties: "application/vnd.openxmlformats-package.core-properties+xml",
  extendedProperties: `${OFFICE}.extended-properties+xml`,
  presentation: `${OFFICE}.presentationml.presentation.main+xml`,
  slideshow: `${OFFICE}.presentationml.slideshow.main+xml`,
  presentationMacroEnabled: "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
  slide: `${OFFICE}.presentationml.slide+xml`,
  slideLayout: `${OFFICE}.presentationml.slideLayout+xml`,
  slideMaster: `${OFFICE}.presentationml.slideMaster+xml`,
  notesMaster: `${OFFICE}.presentationml.notesMaster+xml`,
  notesSlide: `${OFFICE}.presentationml.notesSlide+xml`,
  theme: `${OFFICE}.theme+xml`,
  chart: `${OFFICE}.drawingml.chart+xml`,
  /** An `.xlsx` package, embedded in a chart. */
  spreadsheet: `${OFFICE}.spreadsheetml.sheet`,
  workbook: `${OFFICE}.spreadsheetml.sheet.main+xml`,
  worksheet: `${OFFICE}.spreadsheetml.worksheet+xml`,
  tableStyles: `${OFFICE}.presentationml.tableStyles+xml`,
} as const;

/** `a:hlinkClick/@action` of a jump to another slide. */
export const SLIDE_JUMP_ACTION = "ppaction://hlinksldjump";

/** `a:ext/@uri` of the extension that holds `ahyp:hlinkClr`. */
export const HYPERLINK_COLOR_EXTENSION = "{A12FA001-AC4F-418D-AE19-62706E023703}";

/**
 * Prefix of `cSld/@name` of a slide and `p:cNvPr/@name` of an object: export writes
 * `lilydeck:<id>` and import restores the id from it (01-canonical.md, "Идентификаторы").
 */
export const OBJECT_NAME_PREFIX = "lilydeck:";

/** `lilydeck:<id>`. */
export const objectName = (id: string): string => `${OBJECT_NAME_PREFIX}${id}`;
