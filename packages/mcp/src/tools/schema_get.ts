/**
 * `schema_get` (14-mcp.md): JSON Schema of the core's documents, for an agent that needs
 * canonical operations. The schemas come from the core package (`lilydeck/schema/*.json`)
 * and are inlined into the build.
 */
import { FORMAT_VERSION } from "lilydeck";
import deckSchema from "lilydeck/schema/deck-0.1.json" with { type: "json" };
import opsSchema from "lilydeck/schema/ops-0.1.json" with { type: "json" };
import templateSchema from "lilydeck/schema/template-0.1.json" with { type: "json" };
import { z } from "zod";
import { defineTool } from "./contract.ts";

const SCHEMAS: Readonly<Record<"ops" | "deck" | "template", Record<string, unknown>>> = {
  ops: opsSchema,
  deck: deckSchema,
  template: templateSchema,
};

const Input = z.strictObject({
  name: z
    .enum(["ops", "deck", "template"])
    .describe("Document: 'ops' (a batch of operations), 'deck' or 'template'."),
});

const Output = z.strictObject({
  name: z.string(),
  formatVersion: z.string(),
  schema: z.looseObject({}),
});

export const schemaGet = defineTool({
  name: "schema_get",
  title: "Get a JSON Schema",
  description:
    "Returns the JSON Schema (draft 2020-12) of a core document: 'ops' for the full " +
    "operation syntax, 'deck' for canonical slides and elements, 'template'. Call it when " +
    "you need an element field or limit that the Elements section of deck_apply does not " +
    "name. The schema gives structure only; the chart rules are in deck_apply.",
  action: "info:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  async handler(args) {
    return {
      name: args.name,
      formatVersion: FORMAT_VERSION,
      schema: structuredClone(SCHEMAS[args.name]),
    };
  },
});
