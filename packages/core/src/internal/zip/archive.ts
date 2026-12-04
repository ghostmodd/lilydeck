// The `ZipArchive` object returned by `openZip`: lookup plus lazy, budgeted reads.
import type { Result } from "../../diagnostics/index.ts";
import type { ZipArchive, ZipEntry, ZipLimits, ZipReadOptions } from "./contract.ts";
import { extractEntry, type TotalBudget } from "./extract.ts";
import { partKey } from "./part_name.ts";

/** Entry plus the private facts `openZip` established about it. */
export interface EntryRecord extends ZipEntry {
  readonly crc: number;
  readonly headerStart: number;
  readonly dataStart: number;
  readonly dataEnd: number;
}

export function createArchive(
  bytes: Uint8Array,
  records: readonly EntryRecord[],
  limits: ZipLimits,
): ZipArchive {
  const byKey = new Map<string, ZipEntry>();
  const recordOf = new Map<ZipEntry, EntryRecord>();
  const entries = records.map((record) => {
    const entry: ZipEntry = Object.freeze({
      name: record.name,
      method: record.method,
      compressedSize: record.compressedSize,
      declaredSize: record.declaredSize,
    });
    byKey.set(partKey(record.name), entry);
    recordOf.set(entry, record);
    return entry;
  });
  // Shared by all reads of this archive, including concurrent ones:
  // only bytes actually inflated count (08-security "Лимиты").
  let inflated = 0;
  const total: TotalBudget = {
    limit: limits.maxTotalUncompressedBytes,
    remaining: () => limits.maxTotalUncompressedBytes - inflated,
    consume: (count) => {
      inflated += count;
    },
  };

  return Object.freeze({
    entries: Object.freeze(entries),
    get: (name: string) => byKey.get(partKey(name)),
    read(entry: ZipEntry, options: ZipReadOptions = {}): Promise<Result<Uint8Array>> {
      const record = recordOf.get(entry);
      if (record === undefined)
        throw new Error("ZipArchive.read: entry does not belong to this archive");
      return extractEntry(
        bytes.subarray(record.dataStart, record.dataEnd),
        record,
        limits,
        total,
        options,
      );
    },
  });
}
