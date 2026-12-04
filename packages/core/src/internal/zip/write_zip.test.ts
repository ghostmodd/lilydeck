import { describe, expect, it } from "vitest";
import type { ZipWriteEntry } from "./contract.ts";
import { openZip } from "./open_zip.ts";
import { orderEntries, writeZip } from "./write_zip.ts";

const encoder = new TextEncoder();
const entries: ZipWriteEntry[] = [
  {
    name: "[Content_Types].xml",
    data: encoder.encode('<?xml version="1.0"?><Types/>'),
    compress: true,
  },
  { name: "_rels/.rels", data: encoder.encode("<Relationships/>"), compress: true },
  {
    name: "ppt/media/image1.png",
    data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    compress: false,
  },
  {
    name: "ppt/slides/слайд.xml",
    data: encoder.encode("<p:sld>😀</p:sld>".repeat(50)),
    compress: true,
  },
  { name: "empty.xml", data: new Uint8Array(0), compress: true },
];

describe("writeZip", () => {
  it("round-trips through openZip and read", async () => {
    const opened = openZip(writeZip(entries));
    if (!opened.ok) throw new Error(JSON.stringify(opened.diagnostics));
    expect(opened.value.entries.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (const source of entries) {
      const entry = opened.value.get(source.name)!;
      expect(entry.method).toBe(source.compress ? "deflate" : "store");
      const read = await opened.value.read(entry);
      expect(read.ok && read.value).toEqual(source.data);
    }
  });

  it("is byte-identical across calls (06-export, reproducibility)", () => {
    expect(writeZip(entries)).toEqual(writeZip(entries));
  });

  it("matches a pinned digest, so the Node and browser projects produce the same bytes", () => {
    expect(fnv1a(writeZip(entries))).toBe("7a24fbda");
  });

  it("writes the fixed DOS timestamp 1980-01-01 00:00 and no extra fields", () => {
    const bytes = writeZip([entries[0]!]);
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(10, true)).toBe(0);
    expect(view.getUint16(12, true)).toBe(0x21);
    expect(view.getUint16(28, true)).toBe(0);
  });

  it("stores media uncompressed and sets the UTF-8 flag only for non-ASCII names", () => {
    const opened = openZip(writeZip(entries));
    if (!opened.ok) throw new Error("open failed");
    expect(opened.value.get("ppt/media/image1.png")?.compressedSize).toBe(7);
    const bytes = writeZip([entries[3]!]);
    expect(new DataView(bytes.buffer).getUint16(6, true)).toBe(0x0800);
  });

  it("throws on caller bugs: unsafe or duplicate names", () => {
    expect(() =>
      writeZip([{ name: "../evil", data: new Uint8Array(0), compress: false }]),
    ).toThrow();
    expect(() =>
      writeZip([
        { name: "a.xml", data: new Uint8Array(0), compress: false },
        { name: "A.xml", data: new Uint8Array(0), compress: false },
      ]),
    ).toThrow();
  });
});

describe("orderEntries", () => {
  it("puts leading names first, then the rest ascending by code units", () => {
    const names = [
      "ppt/slides/slide2.xml",
      "_rels/.rels",
      "ppt/B.xml",
      "[Content_Types].xml",
      "ppt/a.xml",
      "docProps/app.xml",
    ];
    const ordered = orderEntries(
      names.map((name) => ({ name })),
      ["[Content_Types].xml", "_rels/.rels"],
    ).map((e) => e.name);
    expect(ordered).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/app.xml",
      "ppt/B.xml",
      "ppt/a.xml",
      "ppt/slides/slide2.xml",
    ]);
  });

  it("skips absent leading names and does not mutate the input", () => {
    const input = [{ name: "b" }, { name: "a" }];
    expect(orderEntries(input, ["deck.json"]).map((e) => e.name)).toEqual(["a", "b"]);
    expect(input.map((e) => e.name)).toEqual(["b", "a"]);
  });
});

function fnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const b of bytes) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
  return hash.toString(16);
}
