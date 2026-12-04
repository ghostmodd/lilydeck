/**
 * Package layout of the export (06-export.md, "Каркас пакета"): part names, media
 * extensions, relationship targets. The OOXML vocabulary itself (namespaces, content
 * types, relationship types) lives in `internal/ooxml/vocabulary.ts` and is re-exported
 * here for the files of `export/`.
 */
import { NS } from "../internal/ooxml/vocabulary.ts";
import { relsPartName } from "../internal/zip/index.ts";

export { CONTENT_TYPE, NS, RELATIONSHIP_TYPE } from "../internal/ooxml/vocabulary.ts";
export { relsPartName };

/** `xmlns` declarations of every PresentationML part root. */
export const PRESENTATION_NAMESPACES = {
  "xmlns:a": NS.a,
  "xmlns:r": NS.r,
  "xmlns:p": NS.p,
} as const;

/** Media part extension by asset type (02-assets.md: PNG, JPEG, GIF only). */
export const MEDIA_EXTENSION = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
} as const;

/** Part names of the package skeleton (06-export.md, "Каркас пакета"). */
export const PART = {
  contentTypes: "[Content_Types].xml",
  rootRels: relsPartName(""),
  core: "docProps/core.xml",
  app: "docProps/app.xml",
  presentation: "ppt/presentation.xml",
  theme: "ppt/theme/theme1.xml",
  notesTheme: "ppt/theme/theme2.xml",
  master: "ppt/slideMasters/slideMaster1.xml",
  layout: "ppt/slideLayouts/slideLayout1.xml",
  notesMaster: "ppt/notesMasters/notesMaster1.xml",
  slide: (n: number) => `ppt/slides/slide${n}.xml`,
  notesSlide: (n: number) => `ppt/notesSlides/notesSlide${n}.xml`,
  media: (name: string) => `ppt/media/${name}`,
} as const;

/** Target of a relationship from `source` to `target` (both part names), relative to the source folder. */
export function relativeTarget(source: string, target: string): string {
  const from = source.split("/").slice(0, -1);
  const to = target.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}

/** Notes page size of the notes master, EMU (portrait letter, as PowerPoint writes it). */
export const NOTES_SIZE = { cx: 6_858_000, cy: 9_144_000 } as const;
