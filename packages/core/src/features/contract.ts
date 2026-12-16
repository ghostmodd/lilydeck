/**
 * Feature contract, root part (09-extensibility.md, "Контракт фичи"): `schema.ts` and
 * `outline.ts`. The other parts are declared next to their entry points:
 * `import/contract.ts`, `export/contract.ts`, `render/contract.ts`.
 */
import type { z } from "zod";
import type { Diagnostic } from "../diagnostics/types.ts";
import type { Deck, Slide } from "../schema/deck.ts";

/**
 * Zod schema of one element type: a strict object whose `type` is a string literal.
 * Strictness makes every unknown field a `schema/unknown-field` error.
 */
export type ElementObjectSchema = z.ZodObject<
  { type: z.ZodLiteral<string> } & z.core.$ZodShape,
  z.core.$strict
>;

/** What `FeatureSchema.check` gets besides the element. Read-only; owned by `validate`. */
export interface CheckContext {
  /** The whole deck; it already passed the structural (Zod) validation. */
  readonly deck: Deck;
  /** The slide that holds the element. */
  readonly slide: Slide;
  readonly slideIndex: number;
  /** Index of the element in `slide.elements` (its z-order position). */
  readonly elementIndex: number;
  /** JSON Pointer of the element, e.g. `/slides/0/elements/3`. */
  readonly path: string;
}

/**
 * `schema.ts` part. `schema` is the single source of truth for the element type: types
 * are inferred from it, the JSON Schema is generated from it, `normalize` follows its
 * canonical annotations (`schema/meta.ts`).
 */
export interface FeatureSchema<S extends ElementObjectSchema = ElementObjectSchema> {
  /** Discriminator value, equal to the `type` literal of `schema`. */
  readonly type: z.infer<S>["type"];
  readonly schema: S;
  /**
   * Checks that structure cannot express: sums, references to the deck, mutually
   * exclusive fields, rules across elements of the slide.
   *
   * Pre: `element` passed `schema`, and the whole deck passed structural validation.
   * Post: returns diagnostics with registry codes and absolute paths under
   * `context.path`; never throws, never mutates. Deck-wide rules (ids, slide links,
   * asset references, slots, off-slide, orphans) are checked by `validate`, not here.
   */
  check(element: z.infer<S>, context: CheckContext): Diagnostic[];
}

/** Common part of every outline element. */
export interface OutlineElementBase {
  readonly id: string;
  readonly type: string;
}

/** One place of an element that holds text (04-semantic.md, "Тексты"). */
export interface ElementText {
  /** JSON Pointer inside the element: `/text`, `/rows/1/cells/0/text`, `/categories/2`. */
  readonly path: string;
  /** Text without markup; `\n` between paragraphs. */
  readonly text: string;
}

/**
 * `outline.ts` part: projection of one element for the agent (04-semantic.md, Outline).
 * Pure and deterministic, no geometry and no style; text is inline Markdown.
 */
export interface FeatureOutliner<E, O extends OutlineElementBase = OutlineElementBase> {
  outline(element: E): O;
  /**
   * Every place of the element that holds text a reader sees, in reading order: never an
   * id, an enum value or a number. Empty texts may be listed; `texts` drops them.
   */
  texts(element: E): ElementText[];
}
