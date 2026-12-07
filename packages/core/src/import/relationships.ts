/**
 * Relationship types and content types of the package (05-import.md, "Пакет"). The
 * importer follows only the allow-listed types; the dropped ones are reported.
 */
import type { DiagnosticCode } from "../diagnostics/codes.ts";
import { CONTENT_TYPE, RELATIONSHIP_TYPE } from "../internal/ooxml/vocabulary.ts";

/** Content types of the main part that are accepted: pptx, ppsx, pptm. */
export const MAIN_CONTENT_TYPES: ReadonlySet<string> = new Set([
  CONTENT_TYPE.presentation,
  CONTENT_TYPE.slideshow,
  CONTENT_TYPE.presentationMacroEnabled,
]);

/** Relationship types whose target is dropped with a diagnostic (05-import.md, "Пакет"). */
const DROPPED: ReadonlyMap<string, DiagnosticCode> = new Map([
  [RELATIONSHIP_TYPE.vbaProject, "import/macros-dropped"],
  [RELATIONSHIP_TYPE.oleObject, "import/embedded-object-dropped"],
  [RELATIONSHIP_TYPE.package, "import/embedded-object-dropped"],
  [RELATIONSHIP_TYPE.control, "import/embedded-object-dropped"],
  [RELATIONSHIP_TYPE.activeXControlBinary, "import/embedded-object-dropped"],
  [RELATIONSHIP_TYPE.font, "import/font-embedded-dropped"],
]);
const MEDIA: ReadonlySet<string> = new Set([
  RELATIONSHIP_TYPE.video,
  RELATIONSHIP_TYPE.audio,
  RELATIONSHIP_TYPE.media,
]);
/** External targets reported with the element that uses them, or kept (hyperlinks). */
const WITH_ELEMENT: ReadonlySet<string> = new Set([
  RELATIONSHIP_TYPE.hyperlink,
  RELATIONSHIP_TYPE.image,
  RELATIONSHIP_TYPE.chart,
]);

/**
 * Diagnostic for a relationship the importer does not follow, or undefined when it is
 * followed or silently ignored (comments, tags, custom XML, thumbnails, printer
 * settings). External targets other than hyperlinks and pictures are
 * `import/external-link-dropped`. Pictures, media and charts are reported by their
 * importers with the element (image.md, chart.md, "Импорт"), so they are not reported here.
 */
export function droppedRelationship(type: string, external: boolean): DiagnosticCode | undefined {
  const dropped = DROPPED.get(type);
  if (dropped !== undefined) return dropped;
  if (MEDIA.has(type)) return undefined;
  if (external && !WITH_ELEMENT.has(type)) return "import/external-link-dropped";
  return undefined;
}
