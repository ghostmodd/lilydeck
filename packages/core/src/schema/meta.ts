import { z } from "zod";

/**
 * Canonical annotations attached to Zod schemas. Generic passes walk a schema together
 * with a value and act on these annotations, so a feature declares its normal form and
 * references in its schema and needs no code in `normalize` or `validate`.
 */
export interface CanonicalMeta {
  /** Numbers are multiples of this step (validated) and rounded to it by `normalize`. */
  readonly precision?: number;
  /** After rounding, `normalize` brings the number into `[0, modulo)`. */
  readonly modulo?: number;
  /** `normalize` upper-cases the string (colors). */
  readonly upperCase?: boolean;
  /** Value of an optional field when it is absent; `normalize` removes fields equal to it. */
  readonly default?: unknown;
  /** The string refers to a manifest key (`asset`) or a slide id (`slide`). */
  readonly ref?: "asset" | "slide";
  /** Runs after the children of the value have been normalized. Must be pure and idempotent. */
  readonly normalize?: (value: unknown) => unknown;
}

export const canonicalRegistry = z.registry<CanonicalMeta>();

/** Adds canonical annotations to `schema` (merged with earlier ones) and returns the same instance. */
export function annotate<S extends z.ZodType>(schema: S, meta: CanonicalMeta): S {
  canonicalRegistry.add(schema, { ...canonicalRegistry.get(schema), ...meta });
  return schema;
}

export function metaOf(schema: z.core.$ZodType): CanonicalMeta | undefined {
  return canonicalRegistry.get(schema);
}

/** Optional field (absent, never `undefined`) whose absence means `value`. */
export function withDefault<S extends z.ZodType>(schema: S, value: z.infer<S>) {
  return annotate(schema.exactOptional(), { default: value });
}
