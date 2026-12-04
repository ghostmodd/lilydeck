// Lazy extraction of one entry: streaming inflate that stops as soon as any budget is exceeded.
// fflate is used only as a raw DEFLATE stream (08-security, decisions S4/R13).
import { Inflate } from "fflate";
import { ok, type DiagnosticCode, type Result } from "../../diagnostics/index.ts";
import { yieldToMacrotask } from "../macrotask.ts";
import type { ZipLimits, ZipReadOptions } from "./contract.ts";
import type { EntryRecord } from "./archive.ts";
import { crc32 } from "./crc32.ts";
import { failure } from "./failure.ts";

/** Archive-wide budget of inflated bytes, shared by all reads of one archive. */
export interface TotalBudget {
  readonly limit: number;
  remaining(): number;
  consume(count: number): void;
}

const MIB = 1024 * 1024;
/** 08-security: the ratio is checked once more than 1 MiB of the entry is inflated. */
const RATIO_CHECK_AFTER = MIB;
/** Upper bound of DEFLATE output per input byte; used to size input chunks to the remaining headroom. */
const MAX_DEFLATE_EXPANSION = 1032;
const MIN_CHUNK = 1024;
const MAX_CHUNK = 16 * 1024;
/**
 * Pushes between yields to the event loop, so that an abort signal can be observed: at most
 * 8 × 16 KiB of input, at most about 13 MiB of output under the default ratio limit.
 */
const PUSHES_PER_YIELD = 8;

export async function extractEntry(
  data: Uint8Array,
  record: EntryRecord,
  limits: ZipLimits,
  total: TotalBudget,
  options: ZipReadOptions,
): Promise<Result<Uint8Array>> {
  const { signal, cap } = options;
  // With a signal every read starts on a new macrotask, so an abort lands between parts.
  if (signal !== undefined) await yieldToMacrotask();
  if (signal?.aborted) return aborted(record);

  const exceeded = (out: number, consumed: number): Result<never> | undefined => {
    if (out > record.declaredSize) {
      return failure("import/zip-inconsistent", "Entry inflates to more than its declared size.", {
        name: record.name,
        declared: record.declaredSize,
      });
    }
    if (out > limits.maxEntryUncompressedBytes) {
      return limitFail("limit/uncompressed-size", record, limits.maxEntryUncompressedBytes);
    }
    if (total.remaining() < 0) return limitFail("limit/uncompressed-size", record, total.limit);
    if (cap !== undefined && out > cap.maxBytes) return limitFail(cap.code, record, cap.maxBytes);
    if (out > RATIO_CHECK_AFTER && out > limits.maxCompressionRatio * consumed) {
      return limitFail("limit/compression-ratio", record, limits.maxCompressionRatio);
    }
    return undefined;
  };

  if (record.method === "store") {
    total.consume(data.length);
    return exceeded(data.length, data.length) ?? verified(data.slice(), record);
  }

  const chunks: Uint8Array[] = [];
  let out = 0;
  const inflater = new Inflate((chunk) => {
    chunks.push(chunk);
    out += chunk.length;
  });
  let pos = 0;
  let pushes = 0;
  do {
    const headroom = Math.min(
      record.declaredSize - out,
      limits.maxEntryUncompressedBytes - out,
      total.remaining(),
      cap === undefined ? Infinity : cap.maxBytes - out,
    );
    const size = Math.min(
      MAX_CHUNK,
      Math.max(MIN_CHUNK, Math.floor(headroom / MAX_DEFLATE_EXPANSION)),
    );
    const end = Math.min(data.length, pos + size);
    const before = out;
    let corrupt = false;
    try {
      inflater.push(data.subarray(pos, end), end === data.length);
    } catch {
      corrupt = true;
    }
    total.consume(out - before);
    if (corrupt) {
      return failure("import/zip-inconsistent", "Entry has invalid deflate data.", {
        name: record.name,
      });
    }
    pos = end;
    const violation = exceeded(out, pos);
    if (violation !== undefined) return violation;
    if (++pushes % PUSHES_PER_YIELD === 0) {
      await yieldToMacrotask();
      if (signal?.aborted) return aborted(record);
    }
  } while (pos < data.length);

  if (out !== record.declaredSize) {
    return failure("import/zip-inconsistent", "Entry inflates to less than its declared size.", {
      name: record.name,
      declared: record.declaredSize,
    });
  }
  return verified(concat(chunks, out), record);
}

function verified(bytes: Uint8Array, record: EntryRecord): Result<Uint8Array> {
  if (crc32(bytes) !== record.crc) {
    return failure(
      "import/zip-inconsistent",
      "Entry checksum does not match the central directory.",
      {
        name: record.name,
      },
    );
  }
  return ok(bytes);
}

function limitFail(code: DiagnosticCode, record: EntryRecord, limit: number): Result<never> {
  return failure(code, "Entry exceeds an extraction limit.", { name: record.name, limit });
}

function aborted(record: EntryRecord): Result<never> {
  return failure("import/aborted", "Reading was aborted.", { name: record.name });
}

function concat(chunks: readonly Uint8Array[], length: number): Uint8Array {
  if (chunks.length === 1 && chunks[0]!.length === length) return chunks[0]!;
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
