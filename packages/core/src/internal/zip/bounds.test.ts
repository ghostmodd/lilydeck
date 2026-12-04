// Output bound of a zip bomb (08-security acceptance, D12) and abort between reads (S-M1).
import { describe, expect, it } from "vitest";
import { bytesOf, craftZip } from "../../../test/support/malicious/zip.ts";
import { openZip } from "./open_zip.ts";
import type { ZipArchive } from "./contract.ts";

const DECLARED = 1000;
const SMALL = 100;
/** One input chunk at the smallest headroom (1 KiB) times the DEFLATE expansion bound. */
const ONE_CHUNK_OUTPUT = 1024 * 1032;

function bombArchive(maxTotalUncompressedBytes: number): ZipArchive {
  const zip = craftZip([
    { name: "bomb", content: new Uint8Array(10 * 1024 * 1024), method: 8, declaredSize: DECLARED },
    { name: "small", content: new Uint8Array(SMALL).fill(1) },
  ]);
  const opened = openZip(zip, { limits: { maxTotalUncompressedBytes } });
  if (!opened.ok) throw new Error(JSON.stringify(opened.diagnostics));
  return opened.value;
}

async function codes(archive: ZipArchive, name: string): Promise<string[]> {
  const result = await archive.read(archive.get(name)!);
  return result.diagnostics.map((d) => d.code);
}

describe("08 acceptance, D12: zip bomb memory bound", () => {
  it("D12: a bomb declaring a small size stops within the declared size plus one chunk of output", async () => {
    // The archive-wide budget counts every inflated byte, failed reads included. If the bomb
    // inflated more than DECLARED + ONE_CHUNK_OUTPUT, the small entry would not fit any more.
    const bounded = bombArchive(DECLARED + ONE_CHUNK_OUTPUT + SMALL);
    expect(await codes(bounded, "bomb")).toEqual(["import/zip-inconsistent"]);
    expect(await codes(bounded, "small")).toEqual([]);
  });

  it("D12: control: the budget does count the bomb's output beyond its declared size", async () => {
    const tight = bombArchive(DECLARED + SMALL);
    expect(await codes(tight, "bomb")).toEqual(["import/zip-inconsistent"]);
    expect(await codes(tight, "small")).toEqual(["limit/uncompressed-size"]);
  });
});

describe("S-M1: abort between reads", () => {
  it("S-M1: with a signal every read starts on a new macrotask, so a later abort is observed", async () => {
    const zip = craftZip([{ name: "a.txt", content: bytesOf("hello"), method: 8 }]);
    const opened = openZip(zip);
    if (!opened.ok) throw new Error("open failed");
    const controller = new AbortController();
    const pending = opened.value.read(opened.value.get("a.txt")!, { signal: controller.signal });
    controller.abort();
    expect((await pending).diagnostics.map((d) => d.code)).toEqual(["import/aborted"]);
  });
});
