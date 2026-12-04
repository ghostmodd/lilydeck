import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  angleToDegrees,
  centipointsToPt,
  degreesToAngle,
  emuToPt,
  fractionToPercentage,
  percentageToFraction,
  ptToCentipoints,
  ptToEmu,
} from "../../src/internal/units.ts";
import { arbDecimal } from "../support/arbitraries.ts";

describe("units", () => {
  it("units: 1 pt is 12700 EMU and 0.01 pt is exactly 127 EMU", () => {
    expect(ptToEmu(1)).toBe(12_700);
    expect(ptToEmu(0.01)).toBe(127);
    expect(ptToEmu(960)).toBe(12_192_000);
    expect(emuToPt(12_192_000)).toBe(960);
  });

  it("units: points survive EMU and hundredths of a point exactly", () => {
    fc.assert(
      fc.property(arbDecimal(-100_000, 100_000), (pt) => {
        const exact = Math.round(pt * 100) / 100 || 0;
        expect(emuToPt(ptToEmu(pt))).toBe(exact);
        expect(centipointsToPt(ptToCentipoints(pt))).toBe(exact);
      }),
    );
  });

  it("units: degrees survive 60000ths of a degree and come back in [0, 360)", () => {
    expect(degreesToAngle(90)).toBe(5_400_000);
    expect(angleToDegrees(-5_400_000)).toBe(270);
    expect(angleToDegrees(21_600_000)).toBe(0);
    fc.assert(
      fc.property(arbDecimal(0, 359.99), (deg) => {
        expect(angleToDegrees(degreesToAngle(deg))).toBe(Math.round(deg * 100) / 100);
      }),
    );
  });

  it("units: fractions survive thousandths of a percent at 0.01 and 0.0001", () => {
    expect(fractionToPercentage(0.5)).toBe(50_000);
    expect(fractionToPercentage(0.1196)).toBe(11_960);
    fc.assert(
      fc.property(arbDecimal(0, 1, 10_000), (f) => {
        expect(percentageToFraction(fractionToPercentage(f), 0.0001)).toBe(
          Math.round(f * 10_000) / 10_000,
        );
      }),
    );
    fc.assert(
      fc.property(arbDecimal(0, 1), (f) => {
        expect(percentageToFraction(fractionToPercentage(f))).toBe(Math.round(f * 100) / 100);
      }),
    );
  });
});
