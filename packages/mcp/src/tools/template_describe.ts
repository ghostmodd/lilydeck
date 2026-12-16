/**
 * `template_describe` (14-mcp.md): what the agent can build — layouts and slots of the
 * server's templates. Without `template`, every template; an unknown name is
 * `mcp/template-not-found`.
 */
import { LIMITS } from "lilideck";
import type { Template } from "lilideck/semantic";
import { z } from "zod";
import { defineTool } from "./contract.ts";
import { SizeOut } from "./support/schemas.ts";
import { requireTemplate } from "./support/templates.ts";

const Input = z.strictObject({
  template: z
    .string()
    .min(1)
    .max(LIMITS.labelLength)
    .optional()
    .describe("Template name; all templates when absent."),
});

const SlotOut = z.strictObject({
  name: z.string(),
  kind: z.string(),
  required: z.boolean(),
  description: z.string(),
  frame: z.strictObject({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  role: z.enum(["title", "body"]).optional(),
  list: z.enum(["bullet", "number"]).optional(),
});

const Output = z.strictObject({
  templates: z.array(
    z.strictObject({
      name: z.string(),
      size: SizeOut,
      layouts: z.array(
        z.strictObject({
          name: z.string(),
          description: z.string(),
          slots: z.array(SlotOut),
        }),
      ),
      theme: z.strictObject({
        colors: z.record(z.string(), z.string()),
        fonts: z.strictObject({ heading: z.string(), body: z.string() }),
      }),
    }),
  ),
});

type Described = z.output<typeof Output>["templates"][number];

function describe(template: Template): Described {
  return {
    name: template.name,
    size: { w: template.size.w, h: template.size.h },
    layouts: template.layouts.map((layout) => ({
      name: layout.name,
      description: layout.description,
      slots: layout.slots.map((slot) => {
        const text = slot as { role?: "title" | "body"; list?: "bullet" | "number" };
        return {
          name: slot.name,
          kind: slot.kind,
          required: slot.required === true,
          description: slot.description,
          frame: { x: slot.x, y: slot.y, w: slot.w, h: slot.h },
          ...(slot.kind === "text" && text.role !== undefined ? { role: text.role } : {}),
          ...(slot.kind === "text" && text.list !== undefined ? { list: text.list } : {}),
        };
      }),
    })),
    theme: {
      colors: { ...template.theme.colors },
      fonts: { heading: template.theme.fonts.heading, body: template.theme.fonts.body },
    },
  };
}

export const templateDescribe = defineTool({
  name: "template_describe",
  title: "Describe templates",
  description:
    "Lists the layouts of the server's templates with their slots: kind, whether required, " +
    "what fits and the slot frame in points (judge picture proportions by it). Also the " +
    "slide size and the theme colors and fonts: style charts, tables and shapes with them. " +
    "Call it before writing addSlide or setSlot operations. Next: deck_create, then deck_apply.",
  action: "info:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  async handler(args, env) {
    const templates =
      args.template === undefined
        ? [...env.settings.templates.values()]
        : [requireTemplate(args.template, env.settings)];
    return { templates: templates.map(describe) };
  },
});
