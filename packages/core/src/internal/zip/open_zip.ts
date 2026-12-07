// Structural parsing of a zip archive by its End of Central Directory and central directory.
// Nothing is inflated here; every check that does not need entry contents happens up front.
import { fail, ok, type Result } from "../../diagnostics/index.ts";
import { parseLimits } from "../../schema/limit_options.ts";
import { DEFAULT_ZIP_LIMITS, type OpenZipOptions, type ZipArchive } from "./contract.ts";
import { failure } from "./failure.ts";
import { partKey, partNameProblem } from "./part_name.ts";
import { createArchive, type EntryRecord } from "./archive.ts";

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_STRONG_ENCRYPTION = 0x0040;
const FLAG_UTF8 = 0x0800;
const EXTRA_ZIP64 = 0x0001;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Parses the archive structure. Never throws on malformed input. */
export function openZip(bytes: Uint8Array, options: OpenZipOptions = {}): Result<ZipArchive> {
  const parsed = parseLimits(DEFAULT_ZIP_LIMITS, options.limits);
  if (!parsed.ok) return fail(parsed.diagnostics);
  const limits = parsed.value;
  if (bytes.length > limits.maxFileBytes) {
    return failure("limit/file-size", "Archive is larger than the limit.", {
      limit: limits.maxFileBytes,
      actual: bytes.length,
    });
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const startsAsZip =
    bytes.length >= 4 &&
    (view.getUint32(0, true) === SIG_LOCAL || view.getUint32(0, true) === SIG_EOCD);
  if (!startsAsZip) return failure("import/not-zip", "File is not a zip archive.");

  const eocd = findEocd(view);
  if (eocd === undefined)
    return failure("import/zip-inconsistent", "End of central directory not found.");
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === SIG_ZIP64_LOCATOR) {
    return failure("import/zip-unsupported", "ZIP64 archives are not supported.");
  }

  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const entriesOnDisk = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);

  if (
    totalEntries === U16_MAX ||
    entriesOnDisk === U16_MAX ||
    cdSize === U32_MAX ||
    cdOffset === U32_MAX
  ) {
    return failure("import/zip-unsupported", "ZIP64 archives are not supported.");
  }
  if (disk !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    return failure("import/zip-unsupported", "Multi-disk archives are not supported.");
  }
  if (totalEntries > limits.maxEntries) {
    return failure("limit/entries", "Archive has more entries than the limit.", {
      limit: limits.maxEntries,
      actual: totalEntries,
    });
  }
  if (cdOffset + cdSize !== eocd) {
    return failure(
      "import/zip-inconsistent",
      "Central directory does not end where the end record begins.",
    );
  }

  const central = readCentralDirectory(bytes, view, cdOffset, eocd, totalEntries);
  if (!central.ok) return central;
  const located = locateData(bytes, view, central.value, cdOffset);
  if (!located.ok) return located;
  return ok(createArchive(bytes, located.value, limits));
}

function findEocd(view: DataView): number | undefined {
  const last = view.byteLength - EOCD_SIZE;
  const first = Math.max(0, last - MAX_COMMENT);
  for (let pos = last; pos >= first; pos--) {
    if (view.getUint32(pos, true) !== SIG_EOCD) continue;
    // The record must end exactly at the end of the file: no trailing data.
    if (pos + EOCD_SIZE + view.getUint16(pos + 20, true) === view.byteLength) return pos;
  }
  return undefined;
}

interface CentralRecord {
  readonly name: string;
  readonly nameBytes: Uint8Array;
  readonly method: "store" | "deflate";
  readonly crc: number;
  readonly compressedSize: number;
  readonly declaredSize: number;
  readonly localOffset: number;
}

function readCentralDirectory(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  count: number,
): Result<CentralRecord[]> {
  const records: CentralRecord[] = [];
  const keys = new Set<string>();
  let pos = start;
  for (let i = 0; i < count; i++) {
    if (pos + CENTRAL_SIZE > end || view.getUint32(pos, true) !== SIG_CENTRAL) {
      return failure(
        "import/zip-inconsistent",
        "Central directory entry is truncated or malformed.",
      );
    }
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const declaredSize = view.getUint32(pos + 24, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const diskStart = view.getUint16(pos + 34, true);
    const localOffset = view.getUint32(pos + 42, true);
    const nameStart = pos + CENTRAL_SIZE;
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > end)
      return failure("import/zip-inconsistent", "Central directory entry exceeds the directory.");

    const nameBytes = bytes.subarray(nameStart, nameStart + nameLength);
    const extra = bytes.subarray(nameStart + nameLength, nameStart + nameLength + extraLength);
    if (
      compressedSize === U32_MAX ||
      declaredSize === U32_MAX ||
      localOffset === U32_MAX ||
      hasExtraField(extra, EXTRA_ZIP64)
    ) {
      return failure("import/zip-unsupported", "ZIP64 entries are not supported.");
    }
    if (diskStart !== 0)
      return failure("import/zip-unsupported", "Multi-disk archives are not supported.");
    if (flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) {
      return failure("import/zip-unsupported", "Encrypted entries are not supported.", {
        entry: i,
      });
    }
    if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
      return failure("import/zip-unsupported", "Unsupported compression method.", {
        entry: i,
        method,
      });
    }

    const name = decodeName(nameBytes, (flags & FLAG_UTF8) !== 0);
    if (name === undefined) {
      return failure(
        "import/unsafe-part-name",
        "Entry name is not valid for its declared encoding.",
        { entry: i },
      );
    }
    // A directory entry (I106) is skipped when it is empty and its name without the slash is safe.
    const isDirectory = name.endsWith("/") && declaredSize === 0;
    const problem = partNameProblem(isDirectory ? name.slice(0, -1) : name);
    if (problem !== undefined) {
      return failure("import/unsafe-part-name", `Unsafe entry name: ${problem}.`, {
        name,
        reason: problem,
      });
    }
    if (isDirectory) {
      pos = next;
      continue;
    }
    const key = partKey(name);
    if (keys.has(key)) {
      return failure("import/zip-inconsistent", "Two entries have the same name ignoring case.", {
        name,
      });
    }
    keys.add(key);
    if (method === METHOD_STORE && compressedSize !== declaredSize) {
      return failure("import/zip-inconsistent", "Stored entry sizes disagree.", { name });
    }
    records.push({
      name,
      nameBytes,
      method: method === METHOD_STORE ? "store" : "deflate",
      crc,
      compressedSize,
      declaredSize,
      localOffset,
    });
    pos = next;
  }
  if (pos !== end)
    return failure("import/zip-inconsistent", "Central directory size does not match its entries.");
  return ok(records);
}

/** Reads local headers, checks them against the directory and checks data regions for overlap. */
function locateData(
  bytes: Uint8Array,
  view: DataView,
  records: readonly CentralRecord[],
  cdOffset: number,
): Result<EntryRecord[]> {
  const located: EntryRecord[] = [];
  for (const record of records) {
    const pos = record.localOffset;
    if (pos + LOCAL_SIZE > cdOffset || view.getUint32(pos, true) !== SIG_LOCAL) {
      return failure("import/zip-inconsistent", "Local header is missing or out of bounds.", {
        name: record.name,
      });
    }
    const flags = view.getUint16(pos + 6, true);
    if (flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) {
      return failure("import/zip-unsupported", "Encrypted entries are not supported.", {
        name: record.name,
      });
    }
    const nameLength = view.getUint16(pos + 26, true);
    const extraLength = view.getUint16(pos + 28, true);
    const nameStart = pos + LOCAL_SIZE;
    const dataStart = nameStart + nameLength + extraLength;
    const dataEnd = dataStart + record.compressedSize;
    if (dataEnd > cdOffset) {
      return failure("import/zip-inconsistent", "Entry data overlaps the central directory.", {
        name: record.name,
      });
    }
    if (!sameBytes(bytes.subarray(nameStart, nameStart + nameLength), record.nameBytes)) {
      return failure(
        "import/zip-inconsistent",
        "Local header name differs from the central directory.",
        {
          name: record.name,
        },
      );
    }
    located.push({
      name: record.name,
      method: record.method,
      compressedSize: record.compressedSize,
      declaredSize: record.declaredSize,
      crc: record.crc,
      headerStart: pos,
      dataStart,
      dataEnd,
    });
  }
  const byStart = [...located].sort((a, b) => a.headerStart - b.headerStart);
  for (let i = 1; i < byStart.length; i++) {
    const previous = byStart[i - 1]!;
    const current = byStart[i]!;
    if (current.headerStart < previous.dataEnd) {
      return failure("import/zip-inconsistent", "Data regions of two entries overlap.", {
        names: [previous.name, current.name],
      });
    }
  }
  return ok(located);
}

function decodeName(nameBytes: Uint8Array, isUtf8: boolean): string | undefined {
  if (isUtf8) {
    try {
      return utf8.decode(nameBytes);
    } catch {
      return undefined;
    }
  }
  let name = "";
  for (const byte of nameBytes) {
    if (byte >= 0x80) return undefined;
    name += String.fromCharCode(byte);
  }
  return name;
}

function hasExtraField(extra: Uint8Array, id: number): boolean {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  let pos = 0;
  while (pos + 4 <= extra.length) {
    if (view.getUint16(pos, true) === id) return true;
    pos += 4 + view.getUint16(pos + 2, true);
  }
  return false;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
