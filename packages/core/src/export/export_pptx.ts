import type { AssetStore } from "../assets/types.ts";
import { verifyAssetBytes } from "../assets/verify.ts";
import { pointer } from "../diagnostics/pointer.ts";
import { createSink, hasErrors, type DiagnosticSink } from "../diagnostics/result.ts";
import type { Result } from "../diagnostics/types.ts";
import { normalize } from "../normalize.ts";
import type { Deck } from "../schema/deck.ts";
import { requireStore } from "../schema/options.ts";
import { validate } from "../validate.ts";
import {
  CONTENT_TYPE,
  MEDIA_EXTENSION,
  PART,
  RELATIONSHIP_TYPE,
  relativeTarget,
  relsPartName,
} from "./ooxml.ts";
import { resolveOptions, type ExportOptions, type ResolvedExportOptions } from "./options.ts";
import { PackageWriter } from "./package_writer.ts";
import { Relationships } from "./relationships.ts";
import {
  appPropertiesPart,
  corePropertiesPart,
  notesMasterPart,
  presentationPart,
  slideLayoutPart,
  slideMasterPart,
  themePart,
} from "./skeleton.ts";
import { writeSlide } from "./slide.ts";

/**
 * Exports a deck and its assets to a pptx file (06-export.md). Pipeline: validate →
 * normalize → asset bytes (missing or mismatching → error, no file) → parts → zip.
 * Pure and byte-reproducible: equal arguments give equal bytes in Node and the browser.
 * Never throws on input; does not touch the network or the file system.
 */
export async function exportPptx(
  deck: Deck,
  store: AssetStore,
  options?: ExportOptions,
): Promise<Result<Uint8Array>> {
  requireStore("exportPptx", store);
  const sink = createSink();
  const resolved = resolveOptions(options);
  if ("diagnostics" in resolved) sink.pushAll(resolved.diagnostics);
  sink.pushAll(validate(deck).diagnostics);
  if (sink.hasErrors() || !("options" in resolved)) return sink.result(new Uint8Array());

  const canonical = normalize(deck);
  const media = await loadAssets(canonical, store, resolved.options, sink);
  if (sink.hasErrors()) return sink.result(new Uint8Array());

  return sink.result(writePackage(canonical, media, resolved.options, sink));
}

/** Step 3: bytes of every manifest asset, checked against the manifest (02-assets.md). */
async function loadAssets(
  deck: Deck,
  store: AssetStore,
  options: ResolvedExportOptions,
  sink: DiagnosticSink,
): Promise<Map<string, Uint8Array>> {
  const media = new Map<string, Uint8Array>();
  // Sequential on purpose: diagnostics come in manifest order on every run.
  for (const [id, meta] of Object.entries(deck.assets)) {
    const bytes = await store.get(id);
    if (bytes === undefined) {
      sink.add("asset/missing", `Asset ${id} is not in the store.`, {
        path: pointer("assets", id),
        data: { id },
      });
      continue;
    }
    const problems = await verifyAssetBytes(id, meta, bytes, { limits: options.assetLimits });
    sink.pushAll(problems);
    if (!hasErrors(problems)) media.set(id, bytes);
  }
  return media;
}

/** Steps 4 and 5: every part of the package, then the archive. */
function writePackage(
  deck: Deck,
  media: ReadonlyMap<string, Uint8Array>,
  options: ResolvedExportOptions,
  sink: DiagnosticSink,
): Uint8Array {
  const parts = new PackageWriter();
  const mediaParts = new Map<string, string>();
  for (const [id, bytes] of media) {
    const type = deck.assets[id]?.type;
    if (type === undefined) continue;
    const name = PART.media(`${id}.${MEDIA_EXTENSION[type]}`);
    parts.addMedia(name, bytes, type);
    mediaParts.set(id, name);
  }

  const target = {
    parts,
    slideNumbers: new Map(deck.slides.map((slide, i) => [slide.id, i + 1])),
    mediaParts,
    partNumbers: new Map<string, number>(),
    partRelationships: new Map<string, Relationships>(),
    diagnostics: sink,
  };
  let bodies = 1;
  deck.slides.forEach((slide, i) => {
    bodies = Math.max(bodies, writeSlide(slide, i + 1, target));
  });
  for (const [source, relationships] of target.partRelationships) {
    parts.addXml(relsPartName(source), relationships.part());
  }
  const hasNotes = deck.slides.some((slide) => slide.notes !== undefined);

  const root = new Relationships();
  root.add(RELATIONSHIP_TYPE.officeDocument, PART.presentation);
  root.add(RELATIONSHIP_TYPE.coreProperties, PART.core);
  root.add(RELATIONSHIP_TYPE.extendedProperties, PART.app);
  parts.addXml(PART.rootRels, root.part());
  parts.addXml(
    PART.core,
    corePropertiesPart(options.timestamp, options.title),
    CONTENT_TYPE.coreProperties,
  );
  parts.addXml(PART.app, appPropertiesPart(), CONTENT_TYPE.extendedProperties);

  // Presentation relationships: master, slides in order, notes master, theme.
  const presentation = new Relationships();
  const fromPresentation = (type: string, part: string) =>
    presentation.add(type, relativeTarget(PART.presentation, part));
  const master = fromPresentation(RELATIONSHIP_TYPE.slideMaster, PART.master);
  const slides = deck.slides.map((_, i) =>
    fromPresentation(RELATIONSHIP_TYPE.slide, PART.slide(i + 1)),
  );
  const notesMaster = hasNotes
    ? fromPresentation(RELATIONSHIP_TYPE.notesMaster, PART.notesMaster)
    : undefined;
  fromPresentation(RELATIONSHIP_TYPE.theme, PART.theme);
  parts.addXml(
    PART.presentation,
    presentationPart(deck.size, { master, slides, notesMaster }),
    CONTENT_TYPE.presentation,
  );
  parts.addXml(relsPartName(PART.presentation), presentation.part());

  parts.addXml(PART.theme, themePart(), CONTENT_TYPE.theme);

  const masterRels = new Relationships();
  const layout = masterRels.add(
    RELATIONSHIP_TYPE.slideLayout,
    relativeTarget(PART.master, PART.layout),
  );
  masterRels.add(RELATIONSHIP_TYPE.theme, relativeTarget(PART.master, PART.theme));
  parts.addXml(PART.master, slideMasterPart(layout), CONTENT_TYPE.slideMaster);
  parts.addXml(relsPartName(PART.master), masterRels.part());

  const layoutRels = new Relationships();
  layoutRels.add(RELATIONSHIP_TYPE.slideMaster, relativeTarget(PART.layout, PART.master));
  parts.addXml(PART.layout, slideLayoutPart(bodies), CONTENT_TYPE.slideLayout);
  parts.addXml(relsPartName(PART.layout), layoutRels.part());

  if (hasNotes) {
    const notesRels = new Relationships();
    notesRels.add(RELATIONSHIP_TYPE.theme, relativeTarget(PART.notesMaster, PART.notesTheme));
    parts.addXml(PART.notesMaster, notesMasterPart(), CONTENT_TYPE.notesMaster);
    parts.addXml(relsPartName(PART.notesMaster), notesRels.part());
    parts.addXml(PART.notesTheme, themePart(), CONTENT_TYPE.theme);
  }
  return parts.toZip();
}
