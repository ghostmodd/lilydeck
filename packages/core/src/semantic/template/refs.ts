import { z } from "zod";
import { appendPointer } from "../../diagnostics/pointer.ts";
import { LIMITS } from "../../schema/limits.ts";
import { ColorSchema, FontNameSchema } from "../../schema/primitives.ts";
import { isRecord } from "../../schema/walk.ts";

/**
 * Theme references of a template (03-template.md): `ColorRef` is `"#RRGGBB"` or `"$name"`
 * of a theme color; `FontRef` is a font name or `"$heading"` / `"$body"`. Which names
 * exist is checked by `validateTemplate`; resolution replaces every reference by its value.
 */

const THEME_REF_PATTERN = new RegExp(`^\\$[A-Za-z0-9_-]{1,${LIMITS.labelLength}}$`);
const ThemeRefSchema = z.string().regex(THEME_REF_PATTERN);

export const ColorRefSchema = z.union([ColorSchema, ThemeRefSchema]);
export const FontRefSchema = z.union([FontNameSchema, ThemeRefSchema]);

/** The only font references. */
export const FONT_REFS = { $heading: "heading", $body: "body" } as const;

export type RefKind = "color" | "font";

type Schema = z.core.$ZodType;

interface Def {
  type: string;
  shape?: Record<string, Schema>;
  element?: Schema;
  valueType?: Schema;
  innerType?: Schema;
  options?: readonly Schema[];
}

const defOf = (schema: Schema): Def => schema._zod.def as unknown as Def;

function refKindOf(schema: Schema): RefKind | undefined {
  if (schema === ColorRefSchema) return "color";
  if (schema === FontRefSchema) return "font";
  return undefined;
}

/**
 * Rebuilds `schema` with every canonical color replaced by `ColorRefSchema` and every
 * font name by `FontRefSchema` (the "DecorElement" of 03-template.md). Checks of the
 * original schemas are kept (`clone` copies the definition).
 */
export function withThemeRefs<S extends Schema>(schema: S): S {
  if ((schema as Schema) === ColorSchema) return ColorRefSchema as unknown as S;
  if ((schema as Schema) === FontNameSchema) return FontRefSchema as unknown as S;
  const def = defOf(schema);
  const clone = (patch: Partial<Def>) =>
    (schema as unknown as z.ZodType).clone({
      ...schema._zod.def,
      ...patch,
    } as never) as unknown as S;
  switch (def.type) {
    case "object":
      return clone({
        shape: Object.fromEntries(
          Object.entries(def.shape ?? {}).map(([key, child]) => [key, withThemeRefs(child)]),
        ),
      });
    case "array":
      return clone({ element: withThemeRefs(def.element as Schema) });
    case "optional":
      return clone({ innerType: withThemeRefs(def.innerType as Schema) });
    case "union":
      return clone({ options: (def.options ?? []).map(withThemeRefs) });
    default:
      return schema;
  }
}

/** Called for every reference leaf; returns the replacement value. */
export type RefVisitor = (kind: RefKind, value: string, path: string) => string;

/**
 * Walks a value that already passed `schema` and maps every `ColorRef` and `FontRef`
 * leaf through `visit`. Returns a new value; the input is not mutated.
 */
export function mapRefs(schema: Schema, value: unknown, visit: RefVisitor, path = ""): unknown {
  const kind = refKindOf(schema);
  if (kind !== undefined) return typeof value === "string" ? visit(kind, value, path) : value;
  const def = defOf(schema);
  switch (def.type) {
    case "object": {
      if (!isRecord(value)) return value;
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(value)) {
        const childSchema = def.shape?.[key];
        out[key] =
          childSchema === undefined
            ? child
            : mapRefs(childSchema, child, visit, appendPointer(path, key));
      }
      return out;
    }
    case "array":
      return Array.isArray(value)
        ? value.map((item, i) =>
            mapRefs(def.element as Schema, item, visit, appendPointer(path, i)),
          )
        : value;
    case "record":
      return isRecord(value)
        ? Object.fromEntries(
            Object.entries(value).map(([key, child]) => [
              key,
              mapRefs(def.valueType as Schema, child, visit, appendPointer(path, key)),
            ]),
          )
        : value;
    case "optional":
      return value === undefined ? value : mapRefs(def.innerType as Schema, value, visit, path);
    case "union": {
      const option = (def.options ?? []).find((o) => z.safeParse(o, value).success);
      return option === undefined ? value : mapRefs(option, value, visit, path);
    }
    default:
      return value;
  }
}
