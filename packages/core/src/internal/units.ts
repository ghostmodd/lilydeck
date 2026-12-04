import { PRECISION } from "../schema/limits.ts";
import { roundToStep } from "../schema/primitives.ts";

/**
 * Unit conversions between the canonical model (points, degrees, fractions) and
 * OOXML integers. To OOXML: `Math.round`. Back: rounded to the canonical precision,
 * so `fromX(toX(v)) === v` for every value that passes `validate`.
 */

export const EMU_PER_PT = 12_700;

/** Points to EMU: `round(pt × 12700)`. 0.01 pt is exactly 127 EMU. */
export const ptToEmu = (pt: number): number => Math.round(pt * EMU_PER_PT);
export const emuToPt = (emu: number): number => roundToStep(emu / EMU_PER_PT, PRECISION.hundredths);

/** Points to hundredths of a point (`a:rPr/@sz`, `a:spcPts/@val`). */
export const ptToCentipoints = (pt: number): number => Math.round(pt * 100);
export const centipointsToPt = (value: number): number =>
  roundToStep(value / 100, PRECISION.hundredths);

/** Degrees to 60000ths of a degree (`a:xfrm/@rot`). */
export const degreesToAngle = (degrees: number): number => Math.round(degrees * 60_000);
/** 60000ths of a degree to degrees in `[0, 360)`. */
export const angleToDegrees = (angle: number): number => {
  const degrees = roundToStep((((angle / 60_000) % 360) + 360) % 360, PRECISION.hundredths);
  return degrees === 360 ? 0 : degrees;
};

/** Fraction (1 = 100%) to thousandths of a percent (`a:alpha`, `a:srcRect`, `a:spcPct`). */
export const fractionToPercentage = (fraction: number): number => Math.round(fraction * 100_000);
/** Thousandths of a percent to a fraction rounded to `step` (0.01 for opacity, 0.0001 for crop). */
export const percentageToFraction = (value: number, step: number = PRECISION.hundredths): number =>
  roundToStep(value / 100_000, step);
