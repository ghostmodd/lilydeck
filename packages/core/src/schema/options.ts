/**
 * The option objects of the public functions (10-diagnostics.md, "Правила"; decisions
 * I28, I93). One convention for every entry point:
 *
 * - The options argument is `undefined` (all defaults) or an object that is not an array.
 *   Anything else, `null` included, is a wrong argument type: `TypeError` (a caller bug).
 * - The contents are input, checked by a strict Zod schema: an unknown key is
 *   `schema/unknown-field`, a wrong type `schema/invalid-type` (host objects and callbacks
 *   included), a bad value `schema/invalid-value`. Paths point into the options object and
 *   `data.source` is `"options"`. A field set to `undefined` is absent.
 * - A function that returns a `Result` returns these diagnostics; one without a `Result`
 *   (`renderSlide`) throws a `TypeError` that lists them.
 *
 * Limit fields are `z.unknown()` here and go through `parseLimits` afterwards.
 */
import { z } from "zod";
import type { AssetStore } from "../assets/types.ts";
import type { DiagnosticCode } from "../diagnostics/codes.ts";
import { fail, ok } from "../diagnostics/result.ts";
import type { Diagnostic, Result } from "../diagnostics/types.ts";
import { issuesToDiagnostics } from "./issues.ts";

/** Zod issues of an option schema as `schema/*` diagnostics marked `data.source = "options"`. */
export function optionDiagnostics(
  issues: readonly z.core.$ZodIssue[],
  input: unknown,
): Diagnostic[] {
  return issuesToDiagnostics(issues, input).map((d) => ({
    ...d,
    data: { ...d.data, source: "options" },
  }));
}

/**
 * The options argument as an object: `undefined` gives `{}`. Throws `TypeError` for
 * `null`, an array or a primitive (`fn` and `name` go into the message).
 */
export function optionsObject(fn: string, value: unknown, name = "options"): object {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    const found = value === null ? "null" : Array.isArray(value) ? "an array" : typeof value;
    throw new TypeError(`${fn}: ${name} must be an object or undefined, not ${found}.`);
  }
  return value;
}

/** Checks the options of a function that returns a `Result` (see the module comment). */
export function parseOptions<S extends z.ZodType>(
  fn: string,
  schema: S,
  value: unknown,
  name = "options",
): Result<z.output<S>> {
  const input = optionsObject(fn, value, name);
  const parsed = schema.safeParse(input);
  return parsed.success ? ok(parsed.data) : fail(optionDiagnostics(parsed.error.issues, input));
}

/** Checks the options of a function without a `Result`: any problem is a `TypeError`. */
export function requireOptions<S extends z.ZodType>(
  fn: string,
  schema: S,
  value: unknown,
  name = "options",
): z.output<S> {
  const parsed = parseOptions(fn, schema, value, name);
  if (parsed.ok) return parsed.value;
  const problems = parsed.diagnostics.map((d) => `${name}${d.path ?? ""}: ${d.message}`);
  throw new TypeError(`${fn}: invalid ${name}: ${problems.join("; ")}`);
}

const INVALID_TYPE = { code: "schema/invalid-type" satisfies DiagnosticCode };

/** A callback option. */
export function callback<T extends (...args: never[]) => unknown>(): z.ZodType<T> {
  return z.custom<T>((value) => typeof value === "function", {
    message: "Expected a function.",
    params: INVALID_TYPE,
  });
}

/** A host object option: an object with the named methods (`AssetStore`, `TextMeasurer`, …). */
export function hostObject<T>(what: string, methods: readonly string[]): z.ZodType<T> {
  return z.custom<T>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      methods.every((m) => typeof (value as Record<string, unknown>)[m] === "function"),
    { message: `Expected ${what} with ${methods.join(", ")}.`, params: INVALID_TYPE },
  );
}

/** `signal` option: only `aborted` is read, so any object with a boolean `aborted` passes. */
export const AbortSignalSchema: z.ZodType<AbortSignal> = z.custom<AbortSignal>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as { aborted?: unknown }).aborted === "boolean",
  { message: "Expected an AbortSignal.", params: INVALID_TYPE },
);

/** `store` option of the import and unpacking functions. */
export const AssetStoreSchema = hostObject<AssetStore>("an AssetStore", ["put", "get", "has"]);

/**
 * Store passed as a positional argument (the pptx writer, the bundle packer): it is the caller's
 * own object, so a wrong one is a caller bug (10-diagnostics.md, "Правила") and throws
 * `TypeError` before any work, whatever the deck holds.
 */
export function requireStore(fn: string, store: unknown): void {
  if (!AssetStoreSchema.safeParse(store).success)
    throw new TypeError(`${fn}: store must be an AssetStore with put, get and has.`);
}
