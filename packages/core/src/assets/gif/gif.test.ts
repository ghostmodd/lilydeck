// GIF walker: structure, dimensions and cleaning (02-assets.md, "Ворота", "Чистка").
import { describe, expect, it } from "vitest";
import {
  ascii,
  concat,
  gifComment,
  gifControl,
  gifXmp,
  referenceGif,
  subBlocks,
  tinyGif,
} from "../../../test/support/images.ts";
import { MAX_BLOCKS } from "../format.ts";
import { admitAsset } from "../gate.ts";
import { GIF_FORMAT } from "./gif.ts";

const problemOf = (bytes: Uint8Array) => {
  const walked = GIF_FORMAT.walk(bytes);
  return walked.ok ? undefined : walked.problem;
};

describe("02 criterion: files truncated in the middle of a block are asset/corrupt (gif)", () => {
  it("every cut inside the image, up to the trailer", async () => {
    const file = referenceGif();
    const imageEnd = file.length - "trailing junk".length;
    for (let cut = 6; cut < imageEnd; cut++) {
      const result = await admitAsset(file.subarray(0, cut));
      expect(
        result.diagnostics.map((d) => d.code),
        `cut at ${cut}`,
      ).toEqual(["asset/corrupt"]);
    }
  });
});

describe("gif structure", () => {
  it("reads the size from the logical screen descriptor; GIF87a is accepted", () => {
    const gif87 = tinyGif();
    gif87.set(ascii("GIF87a"));
    const walked = GIF_FORMAT.walk(gif87);
    expect(walked.ok && [walked.image.width, walked.image.height]).toEqual([4, 2]);
  });

  it("rejects an unknown block, a file without images and a zero size", () => {
    const gif = tinyGif();
    const trailer = gif.length - 1;
    expect(
      problemOf(concat(gif.subarray(0, trailer), Uint8Array.of(0x99), gif.subarray(trailer))),
    ).toMatch(/unknown block/);
    const header = gif.subarray(0, 13 + 12);
    expect(problemOf(concat(header, gifComment("only"), Uint8Array.of(0x3b)))).toBe("no image");
    const zero = gif.slice();
    zero[6] = 0;
    expect(problemOf(zero)).toBe("logical screen has a zero dimension");
  });

  it("an application extension other than XMP is kept", async () => {
    const netscape = concat(Uint8Array.of(0x21, 0xff), subBlocks(ascii("NETSCAPE2.0")));
    const gif = tinyGif([netscape, gifControl()]);
    const result = await admitAsset(gif);
    expect(result.ok && result.value.bytes).toEqual(gif);
  });

  it("removes XMP wherever it is", async () => {
    const result = await admitAsset(tinyGif([gifXmp(), gifComment("a"), gifXmp()]));
    expect(result.ok && result.value.bytes).toEqual(tinyGif([gifComment("a")]));
    expect(result.diagnostics[0]?.data).toEqual({ removed: ["xmp"] });
  });
});

describe("S-L3: a flood of tiny blocks is asset/corrupt (gif)", () => {
  it("S-L3: more than MAX_BLOCKS blocks", () => {
    // An extension with no data: introducer, label, terminator.
    const flood = new Uint8Array(3 * MAX_BLOCKS);
    for (let i = 0; i < MAX_BLOCKS; i++) flood.set([0x21, 0x01, 0x00], i * 3);
    expect(problemOf(tinyGif([flood]))).toBe(`more than ${MAX_BLOCKS} blocks`);
  });
});
