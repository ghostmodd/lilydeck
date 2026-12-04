/**
 * Hostile inputs for output boundaries (render, export): strings that try to become
 * markup, and values of the wrong run-time type (07-render.md, "Критерии приёмки";
 * 11-testing.md). Decks built here do NOT pass `validate` on purpose.
 */
import fc from "fast-check";

/** 07 lists `<script>`, `" onload="`, `javascript:`, `</style>`, `url(`, `expression(`. */
export const HOSTILE_STRINGS = [
  "<script>alert(1)</script>",
  '" onload="alert(1)',
  "' onerror='alert(1)",
  "javascript:alert(1)",
  " JaVaScRiPt:alert(1)",
  "</style><script>alert(1)</script>",
  "url(javascript:alert(1))",
  "expression(alert(1))",
  "red;background:url(https://evil.example/x)",
  "Arial'; } body { background: url(x); x: '",
  "<img src=x onerror=alert(1)>",
  "</p></div><a href=javascript:alert(1)>x</a>",
  "]]><!-- -->",
  "&lt;&amp;&#39;",
  "data:text/html,<script>alert(1)</script>",
  "\u0000\u0007￿\uD800",
] as const;

/** Values of the wrong type for any field: string for a number, object for a color, … */
export const BROKEN_VALUES: readonly unknown[] = [
  "12",
  "#GGGGGG",
  "",
  0,
  -1,
  1e21,
  -1e308,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  true,
  null,
  [],
  ["<script>"],
  {},
  { color: "#FFFFFF" },
  { url: "javascript:alert(1)" },
  { slide: "<script>" },
  Object.create(null) as unknown,
  { toString: "not a function", valueOf: 1 },
  ...HOSTILE_STRINGS,
];

type Json = unknown;

/** Rewrites leaves (`leaf`) and, for containers, optionally the whole node (`node`). */
function rewrite(
  value: Json,
  leaf: (v: Json) => Json,
  node: (v: Json) => { replace: boolean; value?: Json },
): Json {
  const decision = node(value);
  if (decision.replace) return decision.value;
  if (Array.isArray(value)) return value.map((v) => rewrite(v, leaf, node));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, leaf, node)]));
  }
  return leaf(value);
}

/** A source of choices drawn by fast-check: one entry per visited node, cycling. */
function cycle<T>(choices: readonly T[]): () => T {
  let i = 0;
  return () => choices[i++ % choices.length] as T;
}

/**
 * A deck where string fields are replaced by (or wrapped around) hostile strings.
 * Structure and types stay, so the hostile text reaches every renderer.
 */
export function arbHostileDeck<T>(deck: fc.Arbitrary<T>): fc.Arbitrary<T> {
  const choice = fc.record({
    mode: fc.constantFrom("keep", "replace", "prefix", "suffix"),
    text: fc.constantFrom(...HOSTILE_STRINGS),
  });
  return fc.tuple(deck, fc.array(choice, { minLength: 1, maxLength: 64 })).map(([d, choices]) => {
    const next = cycle(choices);
    return rewrite(
      d,
      (v) => {
        if (typeof v !== "string") return v;
        const { mode, text } = next();
        if (mode === "replace") return text;
        if (mode === "prefix") return text + v;
        if (mode === "suffix") return v + text;
        return v;
      },
      () => ({ replace: false }),
    ) as T;
  });
}

/**
 * A deck where random nodes (leaves or whole sub-trees) are replaced by values of the
 * wrong type. The deck and its slides stay objects (anything inside them may break), so
 * most slides are still addressable through `slideIds`.
 */
export function arbBrokenDeck<T>(deck: fc.Arbitrary<T>): fc.Arbitrary<T> {
  const choice = fc.oneof(
    { weight: 6, arbitrary: fc.constant({ replace: false }) },
    {
      weight: 1,
      arbitrary: fc.constantFrom(...BROKEN_VALUES).map((value) => ({ replace: true, value })),
    },
  );
  return fc.tuple(deck, fc.array(choice, { minLength: 1, maxLength: 128 })).map(([d, choices]) => {
    const next = cycle(choices);
    const slides = (d as { slides?: unknown }).slides;
    const broken = rewrite(
      d,
      (v) => v,
      (v) => (v === d || isSlide(v, slides) ? { replace: false } : next()),
    ) as Record<string, unknown>;
    return broken as T;
  });
}

function isSlide(value: Json, slides: unknown): boolean {
  return Array.isArray(slides) && slides.includes(value);
}

/** Ids of slides that `renderSlide` can address in a (possibly broken) deck. */
export function slideIds(deck: unknown): string[] {
  const slides = (deck as { slides?: unknown } | null)?.slides;
  if (!Array.isArray(slides)) return [];
  return slides
    .map((s: unknown) => (typeof s === "object" && s !== null ? (s as { id?: unknown }).id : null))
    .filter((id): id is string => typeof id === "string");
}
