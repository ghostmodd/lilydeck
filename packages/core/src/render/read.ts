/**
 * Readers of deck values that may have any run-time type (07, "Безопасность вывода": the
 * deck may not have passed `validate`). Used by `RenderContext` and, through
 * `contract.ts`, by the feature renderers.
 */

type Loose = Readonly<Record<string, unknown>>;

/** The value if it is a plain object (not null, not an array), otherwise undefined. */
export function record(value: unknown): Loose | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Loose)
    : undefined;
}

/** The value if it is a finite number, otherwise 0 (07). */
export function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Opacity in [0, 1]: absent means 1, anything that is not a finite number means 0. */
export function opacity(value: unknown): number {
  return value === undefined ? 1 : Math.min(Math.max(finite(value), 0), 1);
}
