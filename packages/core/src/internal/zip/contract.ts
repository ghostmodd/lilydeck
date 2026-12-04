// Public contract of internal/zip. Generic zip reader/writer: no knowledge of pptx or bundles.
import type { DiagnosticCode, Result } from "../../diagnostics/index.ts";
import type { ZipLimits } from "../../schema/limit_options.ts";

/** Archive limits: a subset of `ImportLimits` (08-security "Лимиты"); defaults live in the root. */
export { DEFAULT_ZIP_LIMITS, type ZipLimits } from "../../schema/limit_options.ts";

/** One entry of the central directory. Only obtainable from `ZipArchive`; already passed every structural check. */
export interface ZipEntry {
  /** Name exactly as stored (validated by the part name rules). */
  readonly name: string;
  readonly method: "store" | "deflate";
  readonly compressedSize: number;
  /** Size declared by the archive; untrusted, enforced during `read`. */
  readonly declaredSize: number;
}

export interface ZipReadOptions {
  /** Aborted signal: `import/aborted`. Checked before and during inflation. */
  readonly signal?: AbortSignal;
  /** Extra cap for this read (e.g. `maxXmlPartBytes`); exceeding it fails with `code`. */
  readonly cap?: { readonly maxBytes: number; readonly code: DiagnosticCode };
}

export interface ZipArchive {
  /** Entries in central directory order. */
  readonly entries: readonly ZipEntry[];
  /** OPC-normalized lookup: case-insensitive and percent-decoding-insensitive. */
  get(name: string): ZipEntry | undefined;
  /**
   * Lazily inflates one entry, enforcing limits on actually inflated bytes, the declared
   * size and the CRC. Throws only if `entry` does not belong to this archive (caller bug).
   */
  read(entry: ZipEntry, options?: ZipReadOptions): Promise<Result<Uint8Array>>;
}

export interface OpenZipOptions {
  readonly limits?: Partial<ZipLimits>;
}

/** Entry for `writeZip`. */
export interface ZipWriteEntry {
  readonly name: string;
  readonly data: Uint8Array;
  /** `true`: deflate level 6; `false`: stored (already compressed media). */
  readonly compress: boolean;
}
