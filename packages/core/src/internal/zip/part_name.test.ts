import { describe, expect, it } from "vitest";
import { partKey, partNameProblem, resolvePartName } from "./part_name.ts";

describe("partNameProblem (08-security, part name rules)", () => {
  it.each([
    "ppt/presentation.xml",
    "[Content_Types].xml",
    "_rels/.rels",
    "ppt/media/image%201.png",
    "ppt/media/имя.png",
  ])("accepts %s", (name) => {
    expect(partNameProblem(name)).toBeUndefined();
  });

  it.each([
    ["", "empty"],
    ["a".repeat(256), "too long"],
    ["/ppt/slide.xml", "absolute"],
    ["../evil", "dot-dot segment"],
    ["ppt/../evil", "inner dot-dot segment"],
    ["ppt/./slide.xml", "dot segment"],
    ["ppt//slide.xml", "empty segment"],
    ["ppt/", "trailing slash"],
    ["ppt\\slide.xml", "backslash"],
    ["ppt/a\u0001.xml", "control character"],
    ["ppt/a\u0085.xml", "C1 control character"],
    ["c:evil", "colon"],
    ["a*b", "asterisk"],
    ["a?b", "question mark"],
    ['a"b', "quote"],
    ["a<b", "less-than"],
    ["a>b", "greater-than"],
    ["a|b", "pipe"],
    ["ppt%2f..%2fevil", "percent-encoded slash"],
    ["ppt/%2e%2e/evil", "percent-encoded dot segment"],
    ["ppt/a%zz.xml", "malformed percent-encoding"],
  ])("rejects %j (%s)", (name) => {
    expect(partNameProblem(name)).toBeTypeOf("string");
  });

  it("counts characters, not UTF-16 units, for the length limit", () => {
    expect(partNameProblem("😀".repeat(255))).toBeUndefined();
    expect(partNameProblem("😀".repeat(256))).toBeTypeOf("string");
  });
});

describe("partKey", () => {
  it("is case-insensitive and percent-decoding-insensitive", () => {
    expect(partKey("PPT/Media/Image%201.PNG")).toBe(partKey("ppt/media/image 1.png"));
  });
});

describe("resolvePartName", () => {
  it("resolves relative targets against the source part directory", () => {
    expect(resolvePartName("ppt/slides/slide1.xml", "../media/image1.png")).toBe(
      "ppt/media/image1.png",
    );
    expect(resolvePartName("ppt/presentation.xml", "slides/slide1.xml")).toBe(
      "ppt/slides/slide1.xml",
    );
    expect(resolvePartName("ppt/presentation.xml", "./theme/theme1.xml")).toBe(
      "ppt/theme/theme1.xml",
    );
  });

  it("resolves package-level and absolute targets from the root", () => {
    expect(resolvePartName("", "ppt/presentation.xml")).toBe("ppt/presentation.xml");
    expect(resolvePartName("ppt/slides/slide1.xml", "/ppt/media/a.png")).toBe("ppt/media/a.png");
  });

  it.each([
    ["ppt/slides/slide1.xml", "../../../evil.png", "escapes the package"],
    ["", "../evil", "escapes from the root"],
    ["ppt/slides/slide1.xml", "https://example.com/a.png", "external"],
    ["ppt/slides/slide1.xml", "file:///etc/passwd", "file scheme"],
    ["ppt/slides/slide1.xml", "..\\media\\a.png", "backslash"],
    ["ppt/slides/slide1.xml", "media//a.png", "empty segment"],
    ["ppt/slides/slide1.xml", "a.png#frag", "fragment"],
    ["ppt/slides/slide1.xml", "", "empty"],
    ["ppt/slides/slide1.xml", "%2e%2e/%2e%2e/%2e%2e/evil", "encoded escape"],
  ])("rejects %s -> %s (%s)", (source, target) => {
    expect(resolvePartName(source, target)).toBeUndefined();
  });
});
