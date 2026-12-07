// Malicious archives from 11-testing "Вредоносные файлы" plus the remaining 08-security zip rules.
import { describe, expect, it } from "vitest";
import { bytesOf, craftZip, extraField } from "../../../test/support/malicious/zip.ts";
import type { ZipLimits } from "./contract.ts";
import { openZip } from "./open_zip.ts";
import { writeZip } from "./write_zip.ts";

function openCode(bytes: Uint8Array, limits?: Partial<ZipLimits>): string | undefined {
  const result = openZip(bytes, limits === undefined ? {} : { limits });
  return result.ok ? undefined : result.diagnostics[0]?.code;
}

async function readCode(
  bytes: Uint8Array,
  name: string,
  limits?: Partial<ZipLimits>,
): Promise<string | undefined> {
  const opened = openZip(bytes, limits === undefined ? {} : { limits });
  if (!opened.ok) throw new Error(`open failed: ${opened.diagnostics[0]?.code}`);
  const entry = opened.value.get(name);
  if (entry === undefined) throw new Error(`no entry ${name}`);
  const result = await opened.value.read(entry);
  return result.ok ? undefined : result.diagnostics[0]?.code;
}

const small = bytesOf("hello, world");

describe("openZip: file-level checks", () => {
  it("rejects a file over maxFileBytes with limit/file-size", () => {
    const zip = writeZip([{ name: "a.txt", data: new Uint8Array(200), compress: false }]);
    expect(openCode(zip, { maxFileBytes: 100 })).toBe("limit/file-size");
  });

  it("rejects a non-zip file with import/not-zip", () => {
    expect(openCode(bytesOf("plain text, not an archive"))).toBe("import/not-zip");
    expect(openCode(new Uint8Array(0))).toBe("import/not-zip");
  });

  it("rejects a file truncated in the middle with an import/ error, not an exception", () => {
    const zip = writeZip([
      { name: "a.xml", data: bytesOf("<a/>".repeat(100)), compress: true },
      { name: "b.png", data: small, compress: false },
    ]);
    for (const cut of [4, 30, Math.floor(zip.length / 2), zip.length - 1]) {
      expect(openCode(zip.subarray(0, cut))).toBe("import/zip-inconsistent");
    }
  });

  it("rejects trailing data after the end record", () => {
    const zip = craftZip([{ name: "a", content: small }], { trailing: bytesOf("junk") });
    expect(openCode(zip)).toBe("import/zip-inconsistent");
  });

  it("rejects more than maxEntries (5000) entries with limit/entries", () => {
    const entries = Array.from({ length: 5001 }, (_, i) => ({ name: `f${i}` }));
    expect(openCode(craftZip(entries))).toBe("limit/entries");
    expect(openCode(craftZip(entries.slice(0, 5000)))).toBeUndefined();
  });

  it("rejects a central directory that leaves the file", () => {
    expect(
      openCode(craftZip([{ name: "a", content: small }], { eocd: { cdOffset: 1_000_000 } })),
    ).toBe("import/zip-inconsistent");
  });

  it("rejects an end record that declares more entries than the directory holds", () => {
    expect(
      openCode(
        craftZip([{ name: "a", content: small }], { eocd: { totalEntries: 2, entriesOnDisk: 2 } }),
      ),
    ).toBe("import/zip-inconsistent");
  });
});

describe("openZip: unsupported archives (import/zip-unsupported)", () => {
  it("rejects a ZIP64 locator", () => {
    expect(openCode(craftZip([{ name: "a", content: small }], { zip64Locator: true }))).toBe(
      "import/zip-unsupported",
    );
  });

  it("rejects ZIP64 markers in the end record", () => {
    expect(
      openCode(craftZip([{ name: "a", content: small }], { eocd: { totalEntries: 0xffff } })),
    ).toBe("import/zip-unsupported");
  });

  it("rejects ZIP64 sizes and the ZIP64 extra field in an entry", () => {
    expect(openCode(craftZip([{ name: "a", content: small, declaredSize: 0xffffffff }]))).toBe(
      "import/zip-unsupported",
    );
    expect(
      openCode(
        craftZip([
          { name: "a", content: small, centralExtra: extraField(0x0001, new Uint8Array(16)) },
        ]),
      ),
    ).toBe("import/zip-unsupported");
  });

  it("rejects multi-disk archives", () => {
    expect(openCode(craftZip([{ name: "a", content: small }], { eocd: { disk: 1 } }))).toBe(
      "import/zip-unsupported",
    );
    expect(
      openCode(craftZip([{ name: "a", content: small }], { eocd: { entriesOnDisk: 0 } })),
    ).toBe("import/zip-unsupported");
  });

  it("rejects an encrypted entry", () => {
    expect(openCode(craftZip([{ name: "a", content: small, flags: 0x0001 }]))).toBe(
      "import/zip-unsupported",
    );
  });

  it("rejects an unknown compression method", () => {
    expect(openCode(craftZip([{ name: "a", content: small, method: 12 }]))).toBe(
      "import/zip-unsupported",
    );
    expect(openCode(craftZip([{ name: "a", content: small, method: 99 }]))).toBe(
      "import/zip-unsupported",
    );
  });
});

describe("openZip: unsafe names (import/unsafe-part-name)", () => {
  it.each(["../evil", "/abs/evil.xml", "ppt\\evil.xml", "a/./b", "c:evil", "a\u0000b"])(
    "rejects %j",
    (name) => {
      expect(openCode(craftZip([{ name, content: small }]))).toBe("import/unsafe-part-name");
    },
  );

  it("skips empty directory entries and keeps the files", () => {
    const opened = openZip(
      craftZip([
        { name: "ppt/" },
        { name: "ppt/media/", method: 8 },
        { name: "ppt/presentation.xml", content: small },
      ]),
    );
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.entries.map((entry) => entry.name)).toEqual(["ppt/presentation.xml"]);
    expect(opened.value.get("ppt/")).toBeUndefined();
  });

  it.each(["/", "a//", "../", "/abs/", "a/../"])("rejects the directory entry %j", (name) => {
    expect(openCode(craftZip([{ name }]))).toBe("import/unsafe-part-name");
  });

  it("rejects a name ending with a slash that has content", () => {
    expect(openCode(craftZip([{ name: "ppt/", content: small }]))).toBe("import/unsafe-part-name");
  });

  it("rejects non-ASCII bytes without the UTF-8 flag", () => {
    expect(
      openCode(craftZip([{ name: "x", rawName: new Uint8Array([0x61, 0xe9]), content: small }])),
    ).toBe("import/unsafe-part-name");
  });

  it("rejects invalid UTF-8 with the UTF-8 flag and accepts valid UTF-8", () => {
    const invalid = craftZip([
      { name: "x", rawName: new Uint8Array([0x61, 0xff]), flags: 0x0800, content: small },
    ]);
    expect(openCode(invalid)).toBe("import/unsafe-part-name");
    expect(
      openCode(craftZip([{ name: "ppt/имя.xml", flags: 0x0800, content: small }])),
    ).toBeUndefined();
  });
});

describe("openZip: inconsistent archives (import/zip-inconsistent)", () => {
  it("rejects two names that differ only by case", () => {
    expect(openCode(craftZip([{ name: "ppt/Slide.xml" }, { name: "ppt/slide.xml" }]))).toBe(
      "import/zip-inconsistent",
    );
  });

  it("rejects two names that differ only by percent-encoding", () => {
    expect(openCode(craftZip([{ name: "a b.xml" }, { name: "a%20b.xml" }]))).toBe(
      "import/zip-inconsistent",
    );
  });

  it("rejects a local header name that differs from the central directory", () => {
    expect(openCode(craftZip([{ name: "safe.xml", localName: "../evil", content: small }]))).toBe(
      "import/zip-inconsistent",
    );
  });

  it("rejects overlapping data regions", () => {
    // The first entry's declared data runs over the second entry's local header.
    const overlapping = craftZip([
      { name: "a", content: small, compressedSize: 60, declaredSize: 60 },
      { name: "b", content: small },
    ]);
    expect(openCode(overlapping)).toBe("import/zip-inconsistent");
  });

  it("rejects two directory entries pointing at the same local header", () => {
    const shared = craftZip([
      { name: "a", content: small },
      { name: "b", content: small, localOffset: 0 },
    ]);
    expect(openCode(shared)).toBe("import/zip-inconsistent");
  });

  it("rejects entry data that overlaps the central directory", () => {
    expect(
      openCode(craftZip([{ name: "a", content: small, compressedSize: 500, declaredSize: 500 }])),
    ).toBe("import/zip-inconsistent");
  });

  it("rejects a stored entry whose sizes disagree", () => {
    expect(openCode(craftZip([{ name: "a", content: small, declaredSize: 5 }]))).toBe(
      "import/zip-inconsistent",
    );
  });
});

describe("ZipArchive.read: limits and consistency", () => {
  it("stops a zip bomb with limit/compression-ratio", async () => {
    const bomb = craftZip([{ name: "bomb", content: new Uint8Array(10 * 1024 * 1024), method: 8 }]);
    expect(await readCode(bomb, "bomb")).toBe("limit/compression-ratio");
  });

  it("stops a bomb with a small declared size at the declared size (import/zip-inconsistent)", async () => {
    const bomb = craftZip([
      { name: "bomb", content: new Uint8Array(10 * 1024 * 1024), method: 8, declaredSize: 1000 },
    ]);
    expect(await readCode(bomb, "bomb")).toBe("import/zip-inconsistent");
  });

  it("rejects an entry whose declared size is smaller than its actual size", async () => {
    const zip = craftZip([
      { name: "a", content: bytesOf("x".repeat(5000)), method: 8, declaredSize: 100 },
    ]);
    expect(await readCode(zip, "a")).toBe("import/zip-inconsistent");
  });

  it("rejects an entry whose declared size is larger than its actual size", async () => {
    const zip = craftZip([
      { name: "a", content: bytesOf("x".repeat(50)), method: 8, declaredSize: 100 },
    ]);
    expect(await readCode(zip, "a")).toBe("import/zip-inconsistent");
  });

  it("rejects a CRC mismatch", async () => {
    expect(await readCode(craftZip([{ name: "a", content: small, crc: 1 }]), "a")).toBe(
      "import/zip-inconsistent",
    );
    expect(await readCode(craftZip([{ name: "a", content: small, method: 8, crc: 1 }]), "a")).toBe(
      "import/zip-inconsistent",
    );
  });

  it("rejects invalid deflate data", async () => {
    // The directory claims only the first two bytes of the deflate stream: a truncated stream.
    const zip = craftZip([{ name: "a", content: small, method: 8, compressedSize: 2 }]);
    expect(await readCode(zip, "a")).toBe("import/zip-inconsistent");
  });

  it("enforces maxEntryUncompressedBytes on actually inflated bytes", async () => {
    const zip = craftZip([{ name: "a", content: bytesOf("y".repeat(3000)), method: 8 }]);
    expect(await readCode(zip, "a", { maxEntryUncompressedBytes: 1000 })).toBe(
      "limit/uncompressed-size",
    );
    const stored = craftZip([{ name: "a", content: bytesOf("y".repeat(3000)) }]);
    expect(await readCode(stored, "a", { maxEntryUncompressedBytes: 1000 })).toBe(
      "limit/uncompressed-size",
    );
  });

  it("enforces maxTotalUncompressedBytes across reads of entries that are each within limits", async () => {
    const zip = writeZip([
      { name: "a", data: bytesOf("a".repeat(600)), compress: true },
      { name: "b", data: bytesOf("b".repeat(600)), compress: true },
    ]);
    const opened = openZip(zip, { limits: { maxTotalUncompressedBytes: 1000 } });
    if (!opened.ok) throw new Error("open failed");
    const [a, b] = opened.value.entries;
    expect((await opened.value.read(a!)).ok).toBe(true);
    const second = await opened.value.read(b!);
    expect(second.ok).toBe(false);
    expect(second.diagnostics[0]?.code).toBe("limit/uncompressed-size");
  });

  it("counts only entries that were actually read toward the total", async () => {
    const zip = writeZip([
      { name: "big", data: new Uint8Array(5000), compress: true },
      { name: "small", data: small, compress: true },
    ]);
    expect(await readCode(zip, "small", { maxTotalUncompressedBytes: 1000 })).toBeUndefined();
  });

  it("applies a per-read cap with the caller's code", async () => {
    const zip = writeZip([{ name: "a.xml", data: bytesOf("<a/>".repeat(1000)), compress: true }]);
    const opened = openZip(zip);
    if (!opened.ok) throw new Error("open failed");
    const result = await opened.value.read(opened.value.entries[0]!, {
      cap: { maxBytes: 100, code: "limit/xml-size" },
    });
    expect(result.diagnostics[0]?.code).toBe("limit/xml-size");
  });

  it("returns import/aborted for an aborted signal", async () => {
    const zip = writeZip([{ name: "a", data: small, compress: true }]);
    const opened = openZip(zip);
    if (!opened.ok) throw new Error("open failed");
    const controller = new AbortController();
    controller.abort();
    const result = await opened.value.read(opened.value.entries[0]!, { signal: controller.signal });
    expect(result.diagnostics[0]?.code).toBe("import/aborted");
  });

  it("observes an abort during a long inflation", async () => {
    const zip = writeZip([{ name: "a", data: randomBytes(4 * 1024 * 1024), compress: true }]);
    const opened = openZip(zip);
    if (!opened.ok) throw new Error("open failed");
    const controller = new AbortController();
    const pending = opened.value.read(opened.value.entries[0]!, { signal: controller.signal });
    controller.abort();
    expect((await pending).diagnostics[0]?.code).toBe("import/aborted");
  });

  it("throws on an entry from another archive (caller bug)", () => {
    const one = openZip(writeZip([{ name: "a", data: small, compress: false }]));
    const two = openZip(writeZip([{ name: "a", data: small, compress: false }]));
    if (!one.ok || !two.ok) throw new Error("open failed");
    expect(() => one.value.read(two.value.entries[0]!)).toThrow();
  });
});

describe("ZipArchive lookup", () => {
  it("finds entries ignoring case and percent-encoding", () => {
    const opened = openZip(
      writeZip([{ name: "ppt/media/Image 1.png", data: small, compress: false }]),
    );
    if (!opened.ok) throw new Error("open failed");
    expect(opened.value.get("PPT/media/image%201.png")?.name).toBe("ppt/media/Image 1.png");
    expect(opened.value.get("ppt/media/other.png")).toBeUndefined();
  });
});

function randomBytes(length: number): Uint8Array {
  // Deterministic xorshift noise: incompressible enough to force many inflate chunks.
  const bytes = new Uint8Array(length);
  let state = 0x12345678;
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes[i] = state & 0xff;
  }
  return bytes;
}
