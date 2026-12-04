/**
 * Numeric constraints of the canonical model (01-canonical.md, "Ограничения").
 * The only place these numbers live; schemas, normalize and tests import them.
 */
export const PRECISION = {
  /** Lengths, font sizes, rotation, opacity, lineSpacing. 0.01 pt is exactly 127 EMU. */
  hundredths: 0.01,
  /** Crop fractions. */
  tenThousandths: 0.0001,
} as const;

/** Tolerance for "multiple of precision", in units of the precision step. */
export const PRECISION_TOLERANCE = 1e-6;

export const LIMITS = {
  slideSize: { min: 72, max: 4032 },
  position: { min: -100_000, max: 100_000 },
  extent: { min: 0, max: 100_000 },
  rotation: { min: 0, maxExclusive: 360 },
  opacity: { minExclusive: 0, max: 1 },
  strokeWidth: { minExclusive: 0, max: 100 },
  fontSize: { min: 1, max: 400 },
  lineSpacing: { min: 0.5, max: 3 },
  /** Non-negative lengths without an explicit range in the spec: inset (decision I2). */
  spacing: { min: 0, max: 100_000 },
  /** spaceBefore, spaceAfter: `a:spcPts` allows at most 158400 hundredths of a point (decision I33). */
  paragraphSpacing: { min: 0, max: 1584 },
  listLevel: { min: 0, max: 8 },
  fontNameLength: 64,
  runTextLength: 100_000,
  notesLength: 100_000,
  labelLength: 64,
  urlLength: 2048,
  altLength: 2000,
  slides: 2000,
  elementsPerSlide: 5000,
  /** Digits after the id prefix; keeps every id number a safe integer (decisions.md I3). */
  idDigits: 15,
} as const;

/** Default slide size of `createDeck` (01-canonical.md, API). */
export const DEFAULT_SLIDE_SIZE = { w: 960, h: 540 } as const;
