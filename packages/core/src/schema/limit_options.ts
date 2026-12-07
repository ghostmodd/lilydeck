/**
 * Limits of the protective layer (08-security.md, "Лимиты") and strict parsing of limit
 * options. The only home of these defaults: `internal/zip`, `internal/xml`, `import/`
 * and `bundle/` re-export or pick their subsets from here.
 */
import { z } from "zod";
import { fail, ok } from "../diagnostics/result.ts";
import type { Result } from "../diagnostics/types.ts";
import { LIMITS } from "./limits.ts";
import { optionDiagnostics } from "./options.ts";

const MIB = 1024 * 1024;

/** Archive limits of `internal/zip`. */
export interface ZipLimits {
  /** Size of the whole archive. Exceeded: `limit/file-size`. */
  maxFileBytes: number;
  /** Number of central directory entries. Exceeded: `limit/entries`. */
  maxEntries: number;
  /** Sum of bytes actually inflated by all reads of one archive. Exceeded: `limit/uncompressed-size`. */
  maxTotalUncompressedBytes: number;
  /** Bytes actually inflated by one read. Exceeded: `limit/uncompressed-size`. */
  maxEntryUncompressedBytes: number;
  /** Inflated / consumed compressed bytes, checked once an entry inflated more than 1 MiB. Exceeded: `limit/compression-ratio`. */
  maxCompressionRatio: number;
}

/** XML limits of `internal/xml`, per part. */
export interface XmlLimits {
  /** Encoded size of one part in bytes. Exceeded: `limit/xml-size`. */
  maxXmlPartBytes: number;
  /** Element nesting; the root element has depth 1. Exceeded: `limit/xml-depth`. */
  maxXmlDepth: number;
  /** Attributes of one element, namespace declarations included. Exceeded: `limit/xml-attributes`. */
  maxXmlAttributes: number;
  /** Namespace declarations in one part. Exceeded: `limit/xml-namespaces`. */
  maxXmlNamespaceDeclarations: number;
}

/** Limits of `deck.json` in the `.lilideck` container. */
export interface JsonLimits {
  /** Uncompressed size of `deck.json`. Exceeded: `limit/json-size`. */
  maxJsonBytes: number;
  /** Bracket nesting of `deck.json`, counted before parsing. Exceeded: `limit/json-depth`. */
  maxJsonDepth: number;
}

/** All limits of the protective layer; `importPptx` and `unpackBundle` accept any subset. */
export interface ImportLimits extends ZipLimits, XmlLimits, JsonLimits {
  /** Slides listed by the presentation. Exceeded: `limit/slides`. */
  maxSlides: number;
  /** Elements produced for one slide, decor included. Exceeded: `limit/elements`. */
  maxElementsPerSlide: number;
  /**
   * Table cells (rows × columns) and chart points (series × categories) of the whole
   * import, charged before they are built. Exceeded: `limit/grid-cells`.
   */
  maxGridCells: number;
}

export const DEFAULT_ZIP_LIMITS: Readonly<ZipLimits> = Object.freeze({
  maxFileBytes: 50 * MIB,
  maxEntries: 5000,
  maxTotalUncompressedBytes: 250 * MIB,
  maxEntryUncompressedBytes: 100 * MIB,
  maxCompressionRatio: 100,
});

export const DEFAULT_XML_LIMITS: Readonly<XmlLimits> = Object.freeze({
  maxXmlPartBytes: 20 * MIB,
  maxXmlDepth: 128,
  maxXmlAttributes: 256,
  maxXmlNamespaceDeclarations: 20_000,
});

export const DEFAULT_JSON_LIMITS: Readonly<JsonLimits> = Object.freeze({
  maxJsonBytes: 50 * MIB,
  maxJsonDepth: 64,
});

export const DEFAULT_IMPORT_LIMITS: Readonly<ImportLimits> = Object.freeze({
  ...DEFAULT_ZIP_LIMITS,
  ...DEFAULT_XML_LIMITS,
  // The canonical model's own maxima (01-canonical.md): one source for both numbers.
  maxSlides: LIMITS.slides,
  maxElementsPerSlide: LIMITS.elementsPerSlide,
  maxGridCells: 100_000,
  ...DEFAULT_JSON_LIMITS,
});

type LimitSet<T> = { [K in keyof T]: number };

/** A limit is a positive number; Zod 4 numbers already exclude NaN and the infinities. */
const LimitValueSchema = z.number().positive();
const schemas = new WeakMap<object, z.ZodType<Record<string, number | undefined>>>();

function schemaFor(defaults: object): z.ZodType<Record<string, number | undefined>> {
  let schema = schemas.get(defaults);
  if (schema === undefined) {
    const shape = Object.fromEntries(
      Object.keys(defaults).map((key) => [key, LimitValueSchema.optional()]),
    );
    schema = z.strictObject(shape);
    schemas.set(defaults, schema);
  }
  return schema;
}

/**
 * Validates a `limits` option against the names of `defaults` and fills the gaps with them.
 * Every value must be a positive finite number; an unknown name, another type or value is
 * a `schema/*` error whose path points into the options object (`at` is where `limits`
 * sits, default `/limits`) and whose `data.source` is `"options"` (decisions I28). An
 * absent option or a field set to `undefined` keeps the default.
 */
export function parseLimits<T extends LimitSet<T>>(
  defaults: Readonly<T>,
  value: unknown,
  at: readonly string[] = ["limits"],
): Result<T> {
  const parsed = schemaFor(defaults).safeParse(value === undefined ? {} : value);
  if (!parsed.success) {
    const input = at.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);
    const issues = parsed.error.issues.map((issue) => ({ ...issue, path: [...at, ...issue.path] }));
    return fail(optionDiagnostics(issues, input));
  }
  const limits: Record<string, number> = { ...defaults };
  for (const [key, limit] of Object.entries(parsed.data)) {
    if (limit !== undefined) limits[key] = limit;
  }
  return ok(limits as T);
}

/** The limits named in `defaults`, taken from a larger, already parsed set. */
export function pickLimits<T extends LimitSet<T>>(
  defaults: Readonly<T>,
  limits: Readonly<NoInfer<T>>,
): T {
  const picked: Record<string, number> = {};
  for (const key of Object.keys(defaults)) picked[key] = limits[key as keyof T];
  return picked as T;
}
