/**
 * fast-check arbitraries of valid decks of release 0.1. Shared by every test that needs
 * random decks: normalize idempotence, round-trip (G2), render and export fuzzing.
 *
 * Generated decks pass `validate` (warnings such as `image/distorted`,
 * `schema/element-off-slide` and `schema/orphan-asset` may occur) but are not
 * necessarily in normal form: defaults are sometimes written explicitly, adjacent runs
 * may be mergeable and numbers may carry floating point noise.
 */
import fc from "fast-check";
import type { AssetMeta } from "../../src/schema/asset.ts";
import type { Deck, Slide } from "../../src/schema/deck.ts";
import type { NewElement } from "../../src/features/index.ts";
import type { Paragraph, Run, TextBody } from "../../src/schema/text.ts";
import type { Link } from "../../src/schema/common.ts";
import { FORMAT_VERSION } from "../../src/schema/version.ts";

/** Multiple of `1 / scale` in [min, max], sometimes with floating point noise. */
export function arbDecimal(min: number, max: number, scale = 100): fc.Arbitrary<number> {
  const exact = fc
    .integer({ min: Math.ceil(min * scale), max: Math.floor(max * scale) })
    .map((n) => n / scale);
  // 0.1 + 0.2 style noise: computed values that normalize must clean up. Only interior
  // values get noise, so range checks (which are exact) still pass.
  const noisy = exact.map((v) =>
    v > min && v < max ? v + Number.EPSILON * Math.max(Math.abs(v), 1) : v,
  );
  return fc.oneof({ weight: 4, arbitrary: exact }, { weight: 1, arbitrary: noisy });
}

const maybe = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined });

/** Drops keys whose value is undefined (exactOptionalPropertyTypes). */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

export const arbColor = fc
  .integer({ min: 0, max: 0xffffff })
  .map((n) => `#${n.toString(16).padStart(6, "0").toUpperCase()}`);

export const arbFont = fc.constantFrom(
  "Arial",
  "Times New Roman",
  "Liberation Sans",
  "Noto Sans CJK JP",
);

/** Text without forbidden characters; `multiline` adds `\n` and `\t`. */
export function arbText(maxLength: number, multiline: boolean): fc.Arbitrary<string> {
  const chars = fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom(..."abc xyz*[]()\\ АБВ漢字😀") },
    ...(multiline ? [{ weight: 1, arbitrary: fc.constantFrom("\n", "\t") }] : []),
  );
  return fc.array(chars, { maxLength }).map((cs) => cs.join(""));
}

export const arbLabel = fc.stringMatching(/^[A-Za-z0-9_-]{1,12}$/);

const arbBool = maybe(fc.boolean());

export function arbLink(slideIds: readonly string[]): fc.Arbitrary<Link> {
  return fc.oneof(
    fc
      .constantFrom("https://example.com/a", "mailto:team@example.com", "HTTP://EXAMPLE.COM")
      .map((url) => ({ url })),
    fc.constantFrom(...slideIds).map((slide) => ({ slide })),
  );
}

export function arbRun(slideIds: readonly string[]): fc.Arbitrary<Run> {
  return fc
    .record({
      text: arbText(12, true),
      font: arbFont,
      size: arbDecimal(1, 400),
      color: arbColor,
      bold: arbBool,
      italic: arbBool,
      underline: arbBool,
      strike: arbBool,
      link: maybe(arbLink(slideIds)),
    })
    .map(compact) as fc.Arbitrary<Run>;
}

export function arbParagraph(slideIds: readonly string[]): fc.Arbitrary<Paragraph> {
  return fc
    .record({
      runs: fc.array(arbRun(slideIds), { minLength: 1, maxLength: 4 }),
      align: maybe(fc.constantFrom("left", "center", "right", "justify" as const)),
      list: maybe(fc.constantFrom("bullet", "number" as const)),
      level: maybe(fc.integer({ min: 0, max: 8 })),
      lineSpacing: maybe(arbDecimal(0.5, 3)),
      spaceBefore: maybe(arbDecimal(0, 100)),
      spaceAfter: maybe(arbDecimal(0, 100)),
    })
    .map((p) =>
      compact({ ...p, level: p.list === undefined ? undefined : p.level }),
    ) as fc.Arbitrary<Paragraph>;
}

export function arbTextBody(slideIds: readonly string[]): fc.Arbitrary<TextBody> {
  return fc
    .record({
      paragraphs: fc.array(arbParagraph(slideIds), { minLength: 1, maxLength: 4 }),
      valign: maybe(fc.constantFrom("top", "middle", "bottom" as const)),
      inset: maybe(
        fc.record({
          l: arbDecimal(0, 50),
          t: arbDecimal(0, 50),
          r: arbDecimal(0, 50),
          b: arbDecimal(0, 50),
        }),
      ),
      wrap: arbBool,
    })
    .map(compact) as fc.Arbitrary<TextBody>;
}

const arbBox = fc.record({
  x: arbDecimal(-200, 1000),
  y: arbDecimal(-200, 600),
  w: arbDecimal(0.01, 1000),
  h: arbDecimal(0.01, 600),
});

const arbTransform = fc.record({
  rotation: maybe(arbDecimal(0, 359.99)),
  flipH: arbBool,
  flipV: arbBool,
});

const arbOpacity = maybe(arbDecimal(0.01, 1));

export function arbShape(slideIds: readonly string[]): fc.Arbitrary<NewElement> {
  return fc
    .record({
      box: arbBox,
      transform: arbTransform,
      fill: maybe(fc.record({ color: arbColor, opacity: arbOpacity }).map(compact)),
      stroke: maybe(
        fc
          .record({ color: arbColor, width: arbDecimal(0.01, 100), opacity: arbOpacity })
          .map(compact),
      ),
      text: maybe(arbTextBody(slideIds)),
      body: fc.boolean(),
    })
    .map(({ box, transform, fill, stroke, text, body }) =>
      compact({
        type: "shape" as const,
        geometry: "rect" as const,
        ...box,
        ...compact(transform),
        fill,
        stroke,
        text,
        // At most one title per slide is the caller's concern; only "body" here.
        role: text !== undefined && body ? ("body" as const) : undefined,
      }),
    ) as fc.Arbitrary<NewElement>;
}

export function arbImage(
  slideIds: readonly string[],
  assetIds: readonly string[],
): fc.Arbitrary<NewElement> {
  const fraction = arbDecimal(0, 0.49, 10_000);
  return fc
    .record({
      box: arbBox,
      transform: arbTransform,
      asset: fc.constantFrom(...assetIds),
      crop: maybe(fc.record({ l: fraction, t: fraction, r: fraction, b: fraction })),
      mask: maybe(fc.constant("ellipse" as const)),
      opacity: arbOpacity,
      alt: maybe(arbText(20, false)),
      link: maybe(arbLink(slideIds)),
    })
    .map(({ box, transform, ...rest }) =>
      compact({ type: "image" as const, ...box, ...compact(transform), ...compact(rest) }),
    ) as fc.Arbitrary<NewElement>;
}

export const arbAssetId = fc
  .array(fc.constantFrom(..."0123456789abcdef"), { minLength: 32, maxLength: 32 })
  .map((cs) => cs.join(""));

export const arbAssetMeta: fc.Arbitrary<AssetMeta> = fc
  .record({
    type: fc.constantFrom("image/png", "image/jpeg", "image/gif" as const),
    bytes: fc.integer({ min: 1, max: 1_000_000 }),
    width: fc.integer({ min: 1, max: 5000 }),
    height: fc.integer({ min: 1, max: 5000 }),
    orientation: maybe(fc.constantFrom(2, 3, 4, 5, 6, 7, 8 as const)),
  })
  .map(compact) as fc.Arbitrary<AssetMeta>;

export interface DeckShape {
  maxSlides?: number;
  maxElements?: number;
}

/** A valid deck of release 0.1 with sequential ids `s1…`, `e1…`. */
export function arbDeck({ maxSlides = 4, maxElements = 5 }: DeckShape = {}): fc.Arbitrary<Deck> {
  return fc
    .record({
      slideCount: fc.integer({ min: 0, max: maxSlides }),
      assets: fc.uniqueArray(fc.tuple(arbAssetId, arbAssetMeta), {
        minLength: 1,
        maxLength: 3,
        selector: ([id]) => id,
      }),
      template: maybe(arbLabel),
    })
    .chain(({ slideCount, assets, template }) => {
      const slideIds = Array.from({ length: Math.max(slideCount, 1) }, (_, i) => `s${i + 1}`);
      const assetIds = assets.map(([id]) => id);
      const element = fc.oneof(arbShape(slideIds), arbImage(slideIds, assetIds));
      const slide = fc.record({
        elements: fc.array(element, { maxLength: maxElements }),
        background: fc.oneof(
          arbColor.map((color) => ({ color })),
          fc.constantFrom(...assetIds).map((image) => ({ image })),
        ),
        layout: maybe(arbLabel),
        notes: maybe(arbText(30, true)),
        slotted: fc.boolean(),
      });
      return fc.array(slide, { minLength: slideCount, maxLength: slideCount }).map((slides) => {
        let nextElement = 1;
        const built: Slide[] = slides.map(
          ({ elements, slotted, ...rest }, s) =>
            compact({
              id: slideIds[s] as string,
              ...compact(rest),
              elements: elements.map((e, i) =>
                compact({ ...e, id: `e${nextElement++}`, slot: slotted ? `slot${i}` : undefined }),
              ),
            }) as Slide,
        );
        return compact({
          version: FORMAT_VERSION,
          size: { w: 960, h: 540 },
          template,
          assets: Object.fromEntries(assets),
          slides: built,
        }) as Deck;
      });
    });
}
