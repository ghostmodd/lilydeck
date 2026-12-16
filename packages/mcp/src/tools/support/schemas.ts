/**
 * Schema pieces shared by the tools (14-mcp.md, "Общие правила"). Inputs are strict
 * objects. In output schemas the top level is strict while nested core documents (slide,
 * slide outline, diagnostic, template, schema) are open objects: the core defines them.
 */
import { SlideIdSchema, type Outline, type OutlineSlide, type Size, type Slide } from "lilydeck";
import type { Created } from "lilydeck/semantic";
import type { ToolDiagnostic } from "../../errors.ts";
import { z } from "zod";
import opsSchema from "lilydeck/schema/ops-0.1.json" with { type: "json" };
import { DeckIdSchema } from "../../stores/checked_store.ts";

export const DeckIdArg = DeckIdSchema.describe(
  "Deck id, as returned when the deck was created, imported or listed.",
);

export const SlideIdArg = SlideIdSchema.describe("Slide id, as in the outline of the deck.");

/**
 * A single line of 1–200 characters: no control characters. The published pattern spells
 * the class as ranges (`tools/support/publish.ts`).
 */
export const TitleArg = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]*$/u, { message: "A title is one line without control characters." })
  .describe("Deck title, one line.");

/** Names of the nine operations, from the core's JSON Schema of operations. */
export const OP_NAMES: readonly string[] = Object.freeze(
  opsSchema.items.oneOf.map((variant) => variant.properties.op.const),
);

/**
 * The `ops` argument: the server checks only the length (decision M6); the core judges
 * every operation, with paths from the start of the array.
 */
export const opsArg = (min: number) =>
  z
    .array(z.unknown())
    .min(min)
    .max(1000)
    .describe(
      "Operations (see the tool description). Their full JSON Schema: schema_get with name 'ops'.",
    );

/** Published form of an `ops` item: an object with a required `op` of the nine names. */
export function publishOps(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  const ops = properties.ops;
  if (ops === undefined) return schema;
  return {
    ...schema,
    properties: {
      ...properties,
      ops: {
        ...ops,
        items: {
          type: "object",
          properties: { op: { type: "string", enum: [...OP_NAMES] } },
          required: ["op"],
        },
      },
    },
  };
}

/**
 * Open objects for nested core documents, typed as the core types them (the runtime
 * schema checks only the identifying fields).
 */
const open = <T>(schema: z.ZodType): z.ZodType<T> => schema as unknown as z.ZodType<T>;

export const SizeOut = open<Size>(z.looseObject({ w: z.number(), h: z.number() }));
export const DiagnosticOut = open<ToolDiagnostic>(
  z.looseObject({
    code: z.string(),
    severity: z.enum(["error", "warning", "info"]),
    message: z.string(),
  }),
);
export const OutlineSlideOut = open<OutlineSlide>(z.looseObject({ id: z.string() }));
export const SlideOut = open<Slide>(z.looseObject({ id: z.string() }));
export const CreatedOut = open<Created>(z.looseObject({ op: z.number() }));
export const AssetsOut = open<Outline["assets"]>(z.looseObject({}));

/** `diagnostics` and `diagnosticsOmitted` of an output schema. */
export const diagnosticsOut = {
  diagnostics: z.array(DiagnosticOut),
  diagnosticsOmitted: z.number().int().positive().optional(),
};
