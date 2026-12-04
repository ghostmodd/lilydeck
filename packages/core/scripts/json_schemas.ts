/**
 * JSON Schema documents generated from the Zod schemas (13-repo.md, `pnpm gen:schema`).
 * To publish another document (ops, template), append an entry to `JSON_SCHEMAS`.
 */
import { z } from "zod";
import { DeckSchema } from "../src/schema/deck.ts";
import { metaOf } from "../src/schema/meta.ts";
import { FORMAT_VERSION } from "../src/schema/version.ts";
import { OpBatchSchema } from "../src/semantic/ops/schema.ts";
import { TemplateSchema } from "../src/semantic/template/schema.ts";

export interface JsonSchemaDocument {
  /** File name under packages/core/schema/, named by format version (decisions.md I1). */
  file: string;
  title: string;
  schema: z.ZodType;
}

export const JSON_SCHEMAS: readonly JsonSchemaDocument[] = [
  {
    file: `deck-${FORMAT_VERSION}.json`,
    title: `lilideck deck ${FORMAT_VERSION}`,
    schema: DeckSchema,
  },
  {
    file: `ops-${FORMAT_VERSION}.json`,
    title: `lilideck operations ${FORMAT_VERSION}`,
    schema: OpBatchSchema,
  },
  {
    file: `template-${FORMAT_VERSION}.json`,
    title: `lilideck template ${FORMAT_VERSION}`,
    schema: TemplateSchema,
  },
];

/**
 * JSON Schema of one document. Canonical annotations become `default` and a precision
 * note in `description`; precision is not emitted as `multipleOf` because validators
 * compare floats exactly and would reject values such as 1.15.
 */
export function toJsonSchema(document: JsonSchemaDocument): Record<string, unknown> {
  const json = z.toJSONSchema(document.schema, {
    target: "draft-2020-12",
    io: "input",
    override(ctx) {
      const meta = metaOf(ctx.zodSchema);
      if (meta === undefined) return;
      const target = ctx.jsonSchema as Record<string, unknown>;
      if ("default" in meta) target.default = meta.default;
      if (meta.precision !== undefined) {
        const note = `Multiple of ${meta.precision}.`;
        target.description =
          typeof target.description === "string" ? `${target.description} ${note}` : note;
      }
    },
  });
  return { ...json, title: document.title };
}

/** File name → file content, deterministic. */
export function renderJsonSchemas(): Map<string, string> {
  return new Map(
    JSON_SCHEMAS.map((d) => [d.file, `${JSON.stringify(toJsonSchema(d), null, 2)}\n`]),
  );
}
