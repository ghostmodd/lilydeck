import { describe, expect, it } from "vitest";
import { listNumbers } from "./numbering.ts";

const num = (level = 0) => ({ list: "number", level });
const bullet = (level = 0) => ({ list: "bullet", level });
const plain = {};

describe("01: list numbering rule", () => {
  it("01 numbering: consecutive numbered paragraphs count from 1", () => {
    expect(listNumbers([num(), num(), num()])).toEqual([1, 2, 3]);
  });

  it("01 numbering: a plain paragraph breaks the sequence", () => {
    expect(listNumbers([num(), num(), plain, num()])).toEqual([1, 2, undefined, 1]);
  });

  it("01 numbering: a bullet of the same or a lower level breaks it", () => {
    expect(listNumbers([num(1), bullet(1), num(1)])).toEqual([1, undefined, 1]);
    expect(listNumbers([num(1), bullet(0), num(1)])).toEqual([1, undefined, 1]);
  });

  it("01 numbering: deeper paragraphs do not break the sequence", () => {
    expect(listNumbers([num(0), bullet(1), num(1), plain, num(0)])).toEqual([
      1,
      undefined,
      1,
      undefined,
      1,
    ]);
    expect(listNumbers([num(0), bullet(1), num(2), num(0)])).toEqual([1, undefined, 1, 2]);
  });

  it("01 numbering: each level counts on its own; a numbered parent does not restart it", () => {
    expect(listNumbers([num(0), num(1), num(1), num(0), num(1)])).toEqual([1, 1, 2, 2, 3]);
  });

  it("01 numbering: a bullet breaks deeper sequences but not shallower ones", () => {
    expect(listNumbers([num(0), num(2), bullet(1), num(2), num(0)])).toEqual([
      1,
      1,
      undefined,
      1,
      2,
    ]);
  });

  it("01 numbering: invalid levels count as level 0 and never throw", () => {
    expect(
      listNumbers([
        { list: "number", level: "2" },
        { list: "number", level: 99 },
        { list: "number", level: 1.5 },
      ]),
    ).toEqual([1, 2, 3]);
  });
});
