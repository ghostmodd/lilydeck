/**
 * `importPptx` (05-import.md, "Конвейер"): preliminary checks, archive, package,
 * presentation, slides, assets, assembly. Everything not described by the schema is
 * dropped or simplified with a diagnostic; any error ends the import without a deck.
 */
import { z } from "zod";
import type { AssetStore } from "../assets/types.ts";
import { createMemoryAssetStore } from "../assets/memory_store.ts";
import { pointer } from "../diagnostics/pointer.ts";
import { createSink, diagnostic, fail } from "../diagnostics/result.ts";
import type { Result } from "../diagnostics/types.ts";
import { normalize } from "../normalize.ts";
import type { Deck } from "../schema/deck.ts";
import { DEFAULT_SLIDE_SIZE, LIMITS } from "../schema/limits.ts";
import { parseLimits, pickLimits } from "../schema/limit_options.ts";
import { AbortSignalSchema, AssetStoreSchema, parseOptions } from "../schema/options.ts";
import { FORMAT_VERSION } from "../schema/version.ts";
import { validate } from "../validate.ts";
import { yieldToMacrotask } from "../internal/macrotask.ts";
import { RELATIONSHIP_TYPE, STRICT } from "../internal/ooxml/vocabulary.ts";
import { emuToPt } from "../internal/units.ts";
import { attr, child, children, is, namespaceOf, type XmlNode } from "../internal/xml/index.ts";
import { DEFAULT_ZIP_LIMITS, openZip, partKey, relsPartName } from "../internal/zip/index.ts";
import { assignIds } from "./ids.ts";
import { DEFAULT_IMPORT_LIMITS, type ImportLimits } from "./limits.ts";
import { NS, clamp, intAttr } from "./ooxml.ts";
import { ImportFailure, PackageReader, checkAborted, withPart } from "./package.ts";
import { MAIN_CONTENT_TYPES } from "./relationships.ts";
import { ImportSession } from "./session.ts";
import { importSlide, scanDropped, type ImportedSlide } from "./slide.ts";

export interface ImportOptions {
  /** Where pictures go. By default a new in-memory store. */
  store?: AssetStore;
  /** Validated strictly: a bad value or name is a `schema/*` error with `data.source = "options"`. */
  limits?: Partial<ImportLimits>;
  /** Observed between parts, between slides and every few shapes: `import/aborted`. */
  signal?: AbortSignal;
}

/** `ImportOptions` checked like any input (`schema/options.ts`); limits go through `parseLimits`. */
const ImportOptionsSchema = z.strictObject({
  store: AssetStoreSchema.optional(),
  limits: z.unknown().optional(),
  signal: AbortSignalSchema.optional(),
});

/** OLE compound file signature: password-protected pptx and legacy `.ppt` (decisions.md I22). */
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/**
 * Imports a pptx (`.pptx`, `.ppsx`, `.pptm`) into a deck in normal form plus its assets.
 * Never throws on input: every problem is a diagnostic; an error means no deck. Invalid
 * options are `schema/*` diagnostics with `data.source = "options"`; bytes that are not a
 * `Uint8Array` and options that are neither `undefined` nor an object reject with
 * `TypeError` (caller bug).
 */
export async function importPptx(
  bytes: Uint8Array,
  options?: ImportOptions,
): Promise<Result<{ deck: Deck; store: AssetStore }>> {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("importPptx: bytes must be a Uint8Array");
  const parsed = parseOptions("importPptx", ImportOptionsSchema, options);
  if (!parsed.ok) return fail(parsed.diagnostics);
  const limits = parseLimits(DEFAULT_IMPORT_LIMITS, parsed.value.limits);
  if (!limits.ok) return fail(limits.diagnostics);
  const { signal } = parsed.value;
  const store = parsed.value.store ?? createMemoryAssetStore();
  const sink = createSink();
  try {
    const deck = await run(bytes, store, limits.value, signal, sink);
    return sink.result({ deck, store });
  } catch (error) {
    if (error instanceof ImportFailure) return fail([...sink.diagnostics, ...error.diagnostics]);
    return fail([
      ...sink.diagnostics,
      diagnostic("import/internal-error", "Importer defect.", {
        data: { error: error instanceof Error ? error.message : String(error) },
      }),
    ]);
  }
}

async function run(
  bytes: Uint8Array,
  store: AssetStore,
  limits: ImportLimits,
  signal: AbortSignal | undefined,
  sink: ReturnType<typeof createSink>,
): Promise<Deck> {
  // Each step of the assembly below is synchronous and linear in the deck: a yield before
  // and after each bounds the abort latency by the longest single step (05-import.md).
  const pause = async () => {
    await yieldToMacrotask();
    checkAborted(signal);
  };
  checkAborted(signal);
  if (bytes.length > limits.maxFileBytes) {
    throw new ImportFailure([
      diagnostic("limit/file-size", "File is larger than the limit.", {
        data: { size: bytes.length, limit: limits.maxFileBytes },
      }),
    ]);
  }
  if (OLE_SIGNATURE.every((b, i) => bytes[i] === b)) {
    throw new ImportFailure([
      diagnostic("import/encrypted", "File is password-protected or in the legacy binary format."),
    ]);
  }
  const archive = openZip(bytes, { limits: pickLimits(DEFAULT_ZIP_LIMITS, limits) });
  if (!archive.ok) throw new ImportFailure(archive.diagnostics);
  const pkg = new PackageReader(archive.value, limits, signal);
  const session = new ImportSession(pkg, store, limits, signal, sink);

  // Package: the main part and its type.
  const packageRels = await pkg.rels("");
  const relList = [...packageRels.values()];
  if (relList.some((r) => r.type === STRICT.officeDocument)) throw strict(relsPartName(""));
  const main = relList.find((r) => r.type === RELATIONSHIP_TYPE.officeDocument);
  if (main === undefined || main.external || main.broken) throw notPptx("No presentation part.");
  const type = await pkg.contentType(main.target);
  if (type === undefined || !MAIN_CONTENT_TYPES.has(type)) {
    throw notPptx("The main part is not a presentation.", main.target);
  }
  const presentation = await pkg.xml(main.target);
  if (presentation !== undefined && namespaceOf(presentation) === STRICT.presentation) {
    throw strict(main.target);
  }
  if (presentation === undefined || !is(presentation, NS.p, "presentation")) {
    throw notPptx("The main part is not a presentation.", main.target);
  }

  // Presentation: size, slide order, default text style, dropped content.
  const presentationRels = await pkg.rels(main.target);
  session.presentation = { part: main.target, rels: presentationRels };
  scanDropped(session, main.target, presentationRels);
  if (child(presentation, NS.p, "embeddedFontLst") !== undefined) {
    if (!sink.diagnostics.some((d) => d.code === "import/font-embedded-dropped")) {
      sink.add("import/font-embedded-dropped", "Embedded fonts dropped.", {
        data: { part: main.target },
      });
    }
  }
  const size = slideSize(presentation, sink);
  const list = child(presentation, NS.p, "sldIdLst");
  const slideIds = list === undefined ? [] : children(list, NS.p, "sldId");
  if (slideIds.length > limits.maxSlides || slideIds.length > LIMITS.slides) {
    throw new ImportFailure([
      diagnostic("limit/slides", "Too many slides.", {
        data: { count: slideIds.length, limit: Math.min(limits.maxSlides, LIMITS.slides) },
      }),
    ]);
  }
  const slideParts: string[] = [];
  for (const entry of slideIds) {
    const id = attr(entry, "id", NS.r) ?? "";
    const rel = presentationRels.get(id);
    if (rel === undefined || rel.broken || rel.external || rel.type !== RELATIONSHIP_TYPE.slide) {
      sink.add("import/broken-relationship", "Slide relationship is invalid; slide skipped.", {
        data: {
          part: main.target,
          relationship: id,
          ...(rel === undefined ? {} : { target: rel.target }),
        },
      });
      continue;
    }
    if (slideParts.some((p) => partKey(p) === partKey(rel.target))) continue;
    slideParts.push(rel.target);
    session.slideParts.add(partKey(rel.target));
  }

  // Slides, in presentation order.
  const defaultTextStyle = child(presentation, NS.p, "defaultTextStyle");
  const imported: ImportedSlide[] = [];
  for (const part of slideParts) {
    await pause();
    const slide = await importSlide(session, part, imported.length, defaultTextStyle);
    if (slide !== undefined) imported.push(slide);
  }

  // Assembly: ids, slide links, normal form, final validation.
  await pause();
  const slides = assignIds(imported, session, sink);
  const assets = Object.fromEntries([...session.assets].sort(([a], [b]) => (a < b ? -1 : 1)));
  await pause();
  const deck = normalize({ version: FORMAT_VERSION, size, assets, slides });
  await pause();
  const checked = validate(deck);
  await pause();
  if (!checked.ok) {
    throw new ImportFailure([
      diagnostic("import/internal-error", "The imported deck does not pass validation.", {
        data: {
          diagnostics: checked.diagnostics.filter((d) => d.severity === "error").slice(0, 20),
        },
      }),
    ]);
  }
  sink.pushAll(checked.diagnostics);
  return deck;
}

/** `p:sldSz` in points, clamped to the schema range (05-import.md). */
function slideSize(presentation: XmlNode, sink: ReturnType<typeof createSink>): Deck["size"] {
  const node = child(presentation, NS.p, "sldSz");
  const result: Deck["size"] = { ...DEFAULT_SLIDE_SIZE };
  for (const [axis, local] of [
    ["w", "cx"],
    ["h", "cy"],
  ] as const) {
    const emu = intAttr(node, local);
    if (emu === undefined) continue;
    const value = emuToPt(emu);
    const clamped = clamp(value, LIMITS.slideSize.min, LIMITS.slideSize.max);
    if (clamped.clamped) {
      sink.add("import/value-clamped", "Slide size clamped to the schema range.", {
        path: pointer("size", axis),
        data: { field: `size.${axis}`, value },
      });
    }
    result[axis] = clamped.value;
  }
  return result;
}

function notPptx(message: string, part?: string): ImportFailure {
  const d = diagnostic("import/not-pptx", message);
  return new ImportFailure(part === undefined ? [d] : withPart([d], part));
}

function strict(part: string): ImportFailure {
  return new ImportFailure(
    withPart(
      [diagnostic("import/strict-ooxml-unsupported", "Strict OOXML is not supported.")],
      part,
    ),
  );
}
