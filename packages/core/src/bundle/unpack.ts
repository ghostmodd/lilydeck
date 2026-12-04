import { z } from "zod";
import {
  compareAssetRef,
  createMemoryAssetStore,
  detectFormat,
  type AssetStore,
} from "../assets/index.ts";
import { pointer } from "../diagnostics/pointer.ts";
import { createSink, diagnostic, fail, type DiagnosticSink } from "../diagnostics/result.ts";
import type { Result } from "../diagnostics/types.ts";
import {
  DEFAULT_ZIP_LIMITS,
  openZip,
  type ZipArchive,
  type ZipEntry,
} from "../internal/zip/index.ts";
import { normalize } from "../normalize.ts";
import type { Deck } from "../schema/deck.ts";
import {
  DEFAULT_IMPORT_LIMITS,
  parseLimits,
  pickLimits,
  type ImportLimits,
} from "../schema/limit_options.ts";
import { AbortSignalSchema, AssetStoreSchema, parseOptions } from "../schema/options.ts";
import { validate } from "../validate.ts";
import { yieldToMacrotask } from "../internal/macrotask.ts";
import { exceedsJsonDepth } from "./json_depth.ts";
import { DECK_ENTRY, parseAssetEntryName } from "./layout.ts";
import { DEFAULT_BUNDLE_LIMITS, type BundleLimits } from "./limits.ts";

export interface UnpackBundleOptions {
  /**
   * Store that receives the assets; a new in-memory store by default. The assets are put
   * after every structure check, one by one; if a later asset fails, or the unpacking is
   * aborted, the ones already put stay in the store.
   */
  store?: AssetStore;
  /**
   * Any `ImportLimits` name is accepted (02-assets.md); the ones that do not apply to a
   * container (XML, slides, elements) are checked and ignored.
   */
  limits?: Partial<ImportLimits>;
  /** Checked before each step and before each asset: aborted is `import/aborted`. */
  signal?: AbortSignal;
}

/** `UnpackBundleOptions` checked like any input (`schema/options.ts`). */
const UnpackBundleOptionsSchema = z.strictObject({
  store: AssetStoreSchema.optional(),
  limits: z.unknown().optional(),
  signal: AbortSignalSchema.optional(),
});

interface AssetEntry {
  readonly entry: ZipEntry;
  readonly extension: string;
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Reads a `.lilideck` container (02-assets.md, "Контейнер .lilideck") with the protective
 * zip layer of the pptx import. Order: archive structure, entry names, `deck.json` size,
 * nesting (before parsing), `validate`, manifest against entries, then every asset through
 * the store's gate and the manifest check. The deck is returned in normal form. Any
 * error means no result. Never throws on input: an exception from a defect or from a
 * throwing host store becomes `import/internal-error`, as in `importPptx`. Invalid options
 * are `schema/*` diagnostics with `data.source = "options"`; options that are neither
 * `undefined` nor an object, or `bytes` that are not a `Uint8Array`, reject with
 * `TypeError` (caller bugs).
 */
export async function unpackBundle(
  bytes: Uint8Array,
  options?: UnpackBundleOptions,
): Promise<Result<{ deck: Deck; store: AssetStore }>> {
  if (!(bytes instanceof Uint8Array))
    throw new TypeError("unpackBundle: bytes must be a Uint8Array");
  const checked = parseOptions("unpackBundle", UnpackBundleOptionsSchema, options);
  if (!checked.ok) return fail(checked.diagnostics);
  const { store, signal } = checked.value;
  const parsed = parseLimits(DEFAULT_IMPORT_LIMITS, checked.value.limits);
  if (!parsed.ok) return fail(parsed.diagnostics);
  const limits = pickLimits(DEFAULT_BUNDLE_LIMITS, parsed.value);
  const sink = createSink();
  try {
    return await unpack(bytes, limits, { store, signal }, sink);
  } catch (error) {
    return fail([
      ...sink.diagnostics,
      diagnostic("import/internal-error", "Bundle reader defect or a throwing asset store.", {
        data: { error: error instanceof Error ? error.message : String(error) },
      }),
    ]);
  }
}

async function unpack(
  bytes: Uint8Array,
  limits: BundleLimits,
  options: { store?: AssetStore | undefined; signal?: AbortSignal | undefined },
  sink: DiagnosticSink,
): Promise<Result<{ deck: Deck; store: AssetStore }>> {
  const aborted = () => {
    if (options.signal?.aborted !== true) return false;
    sink.add("import/aborted", "Unpacking was aborted.");
    return true;
  };
  // JSON.parse, validate and normalize are synchronous and linear in deck.json: a yield
  // around each bounds the abort latency by the longest single step (05-import.md).
  const paused = async () => {
    await yieldToMacrotask();
    return aborted();
  };
  if (aborted()) return fail([...sink.diagnostics]);
  const opened = openZip(bytes, { limits: pickLimits(DEFAULT_ZIP_LIMITS, limits) });
  if (!opened.ok) return fail(opened.diagnostics);
  const archive = opened.value;

  const { deckEntry, assets } = classifyEntries(archive, sink);
  if (deckEntry === undefined) {
    sink.add("bundle/invalid-structure", `The container has no ${DECK_ENTRY}.`, {
      data: { entry: DECK_ENTRY },
    });
  }
  if (sink.hasErrors() || deckEntry === undefined) return fail([...sink.diagnostics]);

  const deck = await readDeck(archive, deckEntry, limits, sink, options.signal, paused);
  if (deck === undefined || (await paused())) return fail([...sink.diagnostics]);
  checkManifest(deck, assets, sink);
  if (sink.hasErrors()) return fail([...sink.diagnostics]);

  const store = options.store ?? createMemoryAssetStore();
  for (const [id, { entry, extension }] of assets) {
    if (aborted()) return fail([...sink.diagnostics]);
    const path = pointer("assets", id);
    const read = await archive.read(entry);
    if (!read.ok) return fail([...sink.diagnostics, ...read.diagnostics]);
    if (detectFormat(read.value)?.extension !== extension) {
      sink.add(
        "bundle/invalid-structure",
        `${entry.name}: the extension does not match the file signature.`,
        {
          path,
          data: { entry: entry.name },
        },
      );
      continue;
    }
    const put = await store.put(read.value);
    sink.pushAll(put.diagnostics.map((d) => ({ ...d, path })));
    if (put.ok) sink.pushAll(compareAssetRef(id, deck.assets[id]!, put.value));
  }
  if (sink.hasErrors() || (await paused())) return fail([...sink.diagnostics]);
  return sink.result({ deck: normalize(deck), store });
}

/** Only `deck.json` and `assets/<AssetId>.<ext>`, each asset id once. */
function classifyEntries(
  archive: ZipArchive,
  sink: DiagnosticSink,
): { deckEntry: ZipEntry | undefined; assets: Map<string, AssetEntry> } {
  let deckEntry: ZipEntry | undefined;
  const assets = new Map<string, AssetEntry>();
  for (const entry of archive.entries) {
    if (entry.name === DECK_ENTRY) {
      deckEntry = entry;
      continue;
    }
    const asset = parseAssetEntryName(entry.name);
    if (asset === undefined || assets.has(asset.id)) {
      sink.add("bundle/invalid-structure", `Unexpected entry in the container: ${entry.name}.`, {
        data: { entry: entry.name },
      });
      continue;
    }
    assets.set(asset.id, { entry, extension: asset.extension });
  }
  return { deckEntry, assets };
}

async function readDeck(
  archive: ZipArchive,
  entry: ZipEntry,
  limits: BundleLimits,
  sink: DiagnosticSink,
  signal: AbortSignal | undefined,
  paused: () => Promise<boolean>,
): Promise<Deck | undefined> {
  const read = await archive.read(entry, {
    cap: { maxBytes: limits.maxJsonBytes, code: "limit/json-size" },
    ...(signal === undefined ? {} : { signal }),
  });
  if (!read.ok) {
    sink.pushAll(read.diagnostics);
    return undefined;
  }
  if (exceedsJsonDepth(read.value, limits.maxJsonDepth)) {
    sink.add("limit/json-depth", `${DECK_ENTRY} is nested deeper than ${limits.maxJsonDepth}.`, {
      data: { maxJsonDepth: limits.maxJsonDepth },
    });
    return undefined;
  }
  if (await paused()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8.decode(read.value));
  } catch {
    sink.add("bundle/invalid-structure", `${DECK_ENTRY} is not UTF-8 JSON without a BOM.`, {
      data: { entry: DECK_ENTRY },
    });
    return undefined;
  }
  if (await paused()) return undefined;
  const validated = validate(parsed);
  sink.pushAll(validated.diagnostics);
  return validated.ok ? validated.value : undefined;
}

/** Every manifest entry has an asset entry and every asset entry is in the manifest. */
function checkManifest(
  deck: Deck,
  assets: ReadonlyMap<string, AssetEntry>,
  sink: DiagnosticSink,
): void {
  for (const id of Object.keys(deck.assets)) {
    if (!assets.has(id)) {
      sink.add("bundle/invalid-structure", `Asset ${id} of the manifest is not in the container.`, {
        path: pointer("assets", id),
        data: { asset: id },
      });
    }
  }
  for (const [id, { entry }] of assets) {
    if (!Object.hasOwn(deck.assets, id)) {
      sink.add("bundle/invalid-structure", `Unexpected entry in the container: ${entry.name}.`, {
        data: { entry: entry.name },
      });
    }
  }
}
