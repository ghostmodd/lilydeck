// Generator of hand-crafted, possibly malicious zip archives for tests (11-testing "Вредоносные файлы").
// Nothing is stored in the repository: every hostile archive is built here at test time.
import { crc32 } from "../../../src/internal/zip/crc32.ts";
import { deflateRaw } from "../../../src/internal/zip/write_zip.ts";

export interface CraftEntry {
  readonly name: string;
  /** Uncompressed content. */
  readonly content?: Uint8Array;
  /** 0 = store, 8 = deflate (payload deflated here); any other value stores `content` as is. */
  readonly method?: number;
  readonly flags?: number;
  /** Name written into the local header instead of `name`. */
  readonly localName?: string;
  /** Raw name bytes for both headers, overriding `name`. */
  readonly rawName?: Uint8Array;
  /** Central directory overrides. */
  readonly declaredSize?: number;
  readonly compressedSize?: number;
  readonly crc?: number;
  readonly localOffset?: number;
  readonly centralExtra?: Uint8Array;
}

export interface CraftOptions {
  /** Insert a ZIP64 end of central directory locator before the end record. */
  readonly zip64Locator?: boolean;
  /** End record overrides. */
  readonly eocd?: Partial<{
    disk: number;
    cdDisk: number;
    entriesOnDisk: number;
    totalEntries: number;
    cdSize: number;
    cdOffset: number;
  }>;
  /** Bytes appended after the end record. */
  readonly trailing?: Uint8Array;
}

const encoder = new TextEncoder();

export function craftZip(entries: readonly CraftEntry[], options: CraftOptions = {}): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const content = entry.content ?? new Uint8Array(0);
    const method = entry.method ?? 0;
    const payload = method === 8 ? deflateRaw(content) : content;
    const flags = entry.flags ?? 0;
    const crc = crc32(content);
    const name = entry.rawName ?? encoder.encode(entry.name);
    const localName = entry.localName === undefined ? name : encoder.encode(entry.localName);

    const local = new Uint8Array(30 + localName.length + payload.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, content.length, true);
    lv.setUint16(26, localName.length, true);
    local.set(localName, 30);
    local.set(payload, 30 + localName.length);

    const extra = entry.centralExtra ?? new Uint8Array(0);
    const central = new Uint8Array(46 + name.length + extra.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, entry.crc ?? crc, true);
    cv.setUint32(20, entry.compressedSize ?? payload.length, true);
    cv.setUint32(24, entry.declaredSize ?? content.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, extra.length, true);
    cv.setUint32(42, entry.localOffset ?? offset, true);
    central.set(name, 46);
    central.set(extra, 46 + name.length);

    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cdOffset = offset;
  const cdSize = centrals.reduce((sum, c) => sum + c.length, 0);
  const locator = options.zip64Locator === true ? zip64Locator() : new Uint8Array(0);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  const o = options.eocd ?? {};
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, o.disk ?? 0, true);
  ev.setUint16(6, o.cdDisk ?? 0, true);
  ev.setUint16(8, o.entriesOnDisk ?? entries.length, true);
  ev.setUint16(10, o.totalEntries ?? entries.length, true);
  ev.setUint32(12, o.cdSize ?? cdSize + locator.length, true);
  ev.setUint32(16, o.cdOffset ?? cdOffset, true);

  return join([...locals, ...centrals, locator, eocd, options.trailing ?? new Uint8Array(0)]);
}

/** Extra field block with a single field of the given id. */
export function extraField(id: number, body: Uint8Array = new Uint8Array(0)): Uint8Array {
  const field = new Uint8Array(4 + body.length);
  const view = new DataView(field.buffer);
  view.setUint16(0, id, true);
  view.setUint16(2, body.length, true);
  field.set(body, 4);
  return field;
}

export function bytesOf(text: string): Uint8Array {
  return encoder.encode(text);
}

function zip64Locator(): Uint8Array {
  const locator = new Uint8Array(20);
  new DataView(locator.buffer).setUint32(0, 0x07064b50, true);
  return locator;
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
