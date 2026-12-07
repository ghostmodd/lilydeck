import type { z } from "zod";
import { appendPointer } from "../diagnostics/pointer.ts";
import { type CanonicalMeta, metaOf } from "./meta.ts";
import { roundToStep } from "./primitives.ts";

/**
 * Generic traversal of a value along its Zod schema. Used by `normalize` (rounding,
 * colors, defaults, hooks) and by `validate` (references). It never validates: a value
 * that does not fit the schema is returned or skipped unchanged, so `normalize` can run
 * on computed values that have not passed `validate` yet.
 *
 * Supported schema kinds are those the canonical model uses: object, array, record,
 * union (plain and discriminated), optional, nullable and leaves.
 */

type Schema = z.core.$ZodType;

interface Def {
  type: string;
  innerType?: Schema;
  shape?: Record<string, Schema>;
  element?: Schema;
  valueType?: Schema;
  options?: readonly Schema[];
  discriminator?: string;
  values?: readonly unknown[];
}

const defOf = (schema: Schema): Def => schema._zod.def as unknown as Def;

/** Wrappers from the outside in, ending with the core schema. */
function chain(schema: Schema): Schema[] {
  const result = [schema];
  let current = schema;
  // `nullable` (table positions) unwraps like `optional`: a `null` value is a leaf below.
  while (defOf(current).type === "optional" || defOf(current).type === "nullable") {
    const inner = defOf(current).innerType;
    if (inner === undefined) break;
    current = inner;
    result.push(current);
  }
  return result;
}

function metasOf(schemas: readonly Schema[]): CanonicalMeta[] {
  return schemas.flatMap((s) => {
    const meta = metaOf(s);
    return meta === undefined ? [] : [meta];
  });
}

/** Default value declared on an optional field, if any. */
export function defaultOf(schema: Schema): unknown {
  for (const meta of metasOf(chain(schema))) {
    if ("default" in meta) return meta.default;
  }
  return undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]))
    );
  }
  return false;
}

/** Schema of an own field of `shape`; `constructor` and the like are not fields. */
function fieldSchema(shape: Record<string, Schema>, key: string): Schema | undefined {
  return Object.hasOwn(shape, key) ? shape[key] : undefined;
}

/** The option of a union that describes `value`, or undefined. */
function unionOption(def: Def, value: unknown): Schema | undefined {
  if (!isRecord(value)) return undefined;
  const options = def.options ?? [];
  if (def.discriminator !== undefined) {
    const tag = value[def.discriminator];
    return options.find((option) => {
      const field = defOf(option).shape?.[def.discriminator ?? ""];
      return field !== undefined && (defOf(field).values ?? []).includes(tag);
    });
  }
  const keys = Object.keys(value);
  return options.find((option) => {
    const shape = defOf(option).shape;
    return shape !== undefined && keys.length > 0 && keys.every((k) => Object.hasOwn(shape, k));
  });
}

function applyMeta(meta: CanonicalMeta, value: unknown): unknown {
  let result = value;
  if (typeof result === "number" && Number.isFinite(result)) {
    let n = result;
    if (meta.precision !== undefined) n = roundToStep(n, meta.precision);
    if (meta.modulo !== undefined) {
      const m = meta.modulo;
      n = ((n % m) + m) % m;
      if (meta.precision !== undefined) n = roundToStep(n, meta.precision);
      if (n === m) n = 0;
    }
    result = n;
  }
  if (meta.upperCase === true && typeof result === "string") result = result.toUpperCase();
  if (meta.normalize !== undefined) result = meta.normalize(result);
  return result;
}

/**
 * Rebuilds `value` bottom-up: children first, then the annotations of the schema
 * (inner to outer). Optional object fields equal to their declared default are dropped.
 * The input is never mutated.
 */
export function normalizeBySchema(schema: Schema, value: unknown): unknown {
  const schemas = chain(schema);
  const core = schemas.at(-1) ?? schema;
  let result = rebuildChildren(core, value);
  for (const meta of metasOf(schemas.toReversed())) result = applyMeta(meta, result);
  return result;
}

function rebuildChildren(schema: Schema, value: unknown): unknown {
  const def = defOf(schema);
  switch (def.type) {
    case "object": {
      if (!isRecord(value) || def.shape === undefined) return value;
      // Entries, not assignment: an own `__proto__` key of an unvalidated value stays a key.
      const out: [string, unknown][] = [];
      for (const [key, child] of Object.entries(value)) {
        const childSchema = fieldSchema(def.shape, key);
        if (childSchema === undefined) {
          out.push([key, child]);
          continue;
        }
        const normalized = normalizeBySchema(childSchema, child);
        const fallback = defaultOf(childSchema);
        if (fallback !== undefined && deepEqual(normalized, fallback)) continue;
        out.push([key, normalized]);
      }
      return Object.fromEntries(out);
    }
    case "array":
      return Array.isArray(value) && def.element !== undefined
        ? value.map((item) => normalizeBySchema(def.element as Schema, item))
        : value;
    case "record": {
      if (!isRecord(value) || def.valueType === undefined) return value;
      const valueType = def.valueType;
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, normalizeBySchema(valueType, v)]),
      );
    }
    case "union": {
      const option = unionOption(def, value);
      return option === undefined ? value : normalizeBySchema(option, value);
    }
    default:
      return value;
  }
}

/** Called for every value whose schema chain carries canonical annotations. */
export type MetaVisitor = (meta: CanonicalMeta, value: unknown, path: string) => void;

/** Visits `value` top-down along `schema`, reporting annotated nodes with their JSON Pointer. */
export function visitBySchema(
  schema: Schema,
  value: unknown,
  visitor: MetaVisitor,
  path = "",
): void {
  const schemas = chain(schema);
  for (const meta of metasOf(schemas)) visitor(meta, value, path);
  const core = schemas.at(-1) ?? schema;
  const def = defOf(core);
  switch (def.type) {
    case "object":
      if (!isRecord(value) || def.shape === undefined) return;
      for (const [key, child] of Object.entries(value)) {
        const childSchema = fieldSchema(def.shape, key);
        if (childSchema !== undefined) {
          visitBySchema(childSchema, child, visitor, appendPointer(path, key));
        }
      }
      return;
    case "array":
      if (!Array.isArray(value) || def.element === undefined) return;
      value.forEach((item, i) =>
        visitBySchema(def.element as Schema, item, visitor, appendPointer(path, i)),
      );
      return;
    case "record":
      if (!isRecord(value) || def.valueType === undefined) return;
      for (const [key, child] of Object.entries(value)) {
        visitBySchema(def.valueType, child, visitor, appendPointer(path, key));
      }
      return;
    case "union": {
      const option = unionOption(def, value);
      if (option !== undefined) visitBySchema(option, value, visitor, path);
      return;
    }
    default:
      return;
  }
}

/** A reference found in a value: an asset id or a slide id with its location. */
export interface Reference {
  kind: "asset" | "slide";
  id: string;
  path: string;
}

export function collectReferences(schema: Schema, value: unknown): Reference[] {
  const refs: Reference[] = [];
  visitBySchema(schema, value, (meta, node, path) => {
    if (meta.ref !== undefined && typeof node === "string") {
      refs.push({ kind: meta.ref, id: node, path });
    }
  });
  return refs;
}
