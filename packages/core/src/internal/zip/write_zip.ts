// Deterministic zip writer (06-export "Воспроизводимость"): same entries give the same bytes
// in Node and in the browser. No ZIP64, no extra fields, no comments, fixed timestamps.
import { deflateSync } from "fflate";
import type { ZipWriteEntry } from "./contract.ts";
import { crc32 } from "./crc32.ts";
import { partKey, partNameProblem } from "./part_name.ts";

const VERSION = 20;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const DEFLATE_LEVEL = 6;
/** MS-DOS time 00:00:00 and date 1980-01-01. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;

const utf8 = new TextEncoder();

/** Raw DEFLATE at the writer's fixed level. Exposed for test generators that craft archives. */
export function deflateRaw(data: Uint8Array): Uint8Array {
  return deflateSync(data, { level: DEFLATE_LEVEL });
}

/**
 * Writes entries in the given order. Throws on caller bugs only: an unsafe or duplicate
 * name, or sizes that would need ZIP64.
 */
export function writeZip(entries: readonly ZipWriteEntry[]): Uint8Array {
  if (entries.length >= U16_MAX)
    throw new Error("writeZip: too many entries for a non-ZIP64 archive");
  const keys = new Set<string>();
  const prepared = entries.map((entry) => {
    const problem = partNameProblem(entry.name);
    if (problem !== undefined)
      throw new Error(`writeZip: unsafe entry name (${problem}): ${entry.name}`);
    const key = partKey(entry.name);
    if (keys.has(key)) throw new Error(`writeZip: duplicate entry name: ${entry.name}`);
    keys.add(key);
    const name = utf8.encode(entry.name);
    return {
      name,
      flags: isAscii(entry.name) ? 0 : FLAG_UTF8,
      method: entry.compress ? METHOD_DEFLATE : METHOD_STORE,
      crc: crc32(entry.data),
      size: entry.data.length,
      payload: entry.compress ? deflateRaw(entry.data) : entry.data,
    };
  });

  const localSize = prepared.reduce((sum, e) => sum + 30 + e.name.length + e.payload.length, 0);
  const centralSize = prepared.reduce((sum, e) => sum + 46 + e.name.length, 0);
  const totalSize = localSize + centralSize + 22;
  if (totalSize > U32_MAX) throw new Error("writeZip: archive too large for a non-ZIP64 archive");

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];
  let pos = 0;
  for (const e of prepared) {
    offsets.push(pos);
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, VERSION, true);
    view.setUint16(pos + 6, e.flags, true);
    view.setUint16(pos + 8, e.method, true);
    view.setUint16(pos + 10, DOS_TIME, true);
    view.setUint16(pos + 12, DOS_DATE, true);
    view.setUint32(pos + 14, e.crc, true);
    view.setUint32(pos + 18, e.payload.length, true);
    view.setUint32(pos + 22, e.size, true);
    view.setUint16(pos + 26, e.name.length, true);
    view.setUint16(pos + 28, 0, true);
    out.set(e.name, pos + 30);
    out.set(e.payload, pos + 30 + e.name.length);
    pos += 30 + e.name.length + e.payload.length;
  }
  const cdOffset = pos;
  prepared.forEach((e, i) => {
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, VERSION, true);
    view.setUint16(pos + 6, VERSION, true);
    view.setUint16(pos + 8, e.flags, true);
    view.setUint16(pos + 10, e.method, true);
    view.setUint16(pos + 12, DOS_TIME, true);
    view.setUint16(pos + 14, DOS_DATE, true);
    view.setUint32(pos + 16, e.crc, true);
    view.setUint32(pos + 20, e.payload.length, true);
    view.setUint32(pos + 24, e.size, true);
    view.setUint16(pos + 28, e.name.length, true);
    // extra length, comment length, disk start, internal and external attributes stay 0
    view.setUint32(pos + 42, offsets[i]!, true);
    out.set(e.name, pos + 46);
    pos += 46 + e.name.length;
  });
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, pos - cdOffset, true);
  view.setUint32(pos + 16, cdOffset, true);
  return out;
}

/**
 * Deterministic entry order: names from `leading` first, in that order (absent ones skipped),
 * then all other entries ascending by UTF-16 code units (locale-independent).
 * pptx passes `["[Content_Types].xml", "_rels/.rels"]`, the bundle passes `["deck.json"]`.
 */
export function orderEntries<T extends { readonly name: string }>(
  entries: readonly T[],
  leading: readonly string[] = [],
): T[] {
  const rank = (name: string): number => {
    const index = leading.indexOf(name);
    return index === -1 ? leading.length : index;
  };
  return [...entries].sort((a, b) => {
    const byRank = rank(a.name) - rank(b.name);
    if (byRank !== 0) return byRank;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

function isAscii(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) > 0x7f) return false;
  return true;
}
