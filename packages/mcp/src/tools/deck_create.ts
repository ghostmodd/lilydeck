/**
 * `deck_create` (14-mcp.md): a new deck of the size of its template, optionally with a
 * first batch of operations. The deck is created only if the batch applied: a rejected
 * batch is `mcp/operation-failed` and nothing is stored. The server does not check the
 * operations, the core does (decision M6). The result holds a short record of every created
 * slide, not its text (decision M26).
 *
 * `onDeckChange` with `created` runs right after `create`, outside the deck lock: the store
 * hands out the id of the new deck, so its lock cannot be taken in advance (14-mcp.md,
 * "Хуки").
 */
import { LIMITS, createDeck, type Deck } from "lilydeck";
import { apply, type Created, type Op, type Template } from "lilydeck/semantic";
import { z } from "zod";
import { defineTool, type ToolSettings } from "./contract.ts";
import { operationFailed } from "./support/core_result.ts";
import { capDiagnostics } from "./support/diagnostics.ts";
import {
  CreatedOut,
  DeckIdArg,
  TitleArg,
  diagnosticsOut,
  opsArg,
  publishOps,
} from "./support/schemas.ts";
import { SlideSummaryOut, slideSummaries } from "./support/summary.ts";
import { requireTemplate } from "./support/templates.ts";
import { fitMutationResult } from "./support/truncate.ts";

/** Above this length the layout list gives way to a pointer to `template_describe`. */
const MAX_LAYOUT_LIST = 2000;

const Input = z.strictObject({
  title: TitleArg.optional(),
  template: z
    .string()
    .min(1)
    .max(LIMITS.labelLength)
    .optional()
    .describe("Template name; the server default when absent."),
  ops: opsArg(0).optional(),
});

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.literal(1),
  template: z.string(),
  slideCount: z.number().int().nonnegative(),
  created: z.array(CreatedOut),
  createdOmitted: z.number().int().positive().optional(),
  slides: z.array(SlideSummaryOut),
  slidesOmitted: z.number().int().positive().optional(),
  ...diagnosticsOut,
});

/** `name (slot*, slot)` per layout, `*` marking a required slot. */
export function layoutList(template: Template): string {
  return template.layouts
    .map((layout) => {
      const slots = layout.slots.map((slot) => slot.name + (slot.required === true ? "*" : ""));
      return `${layout.name} (${slots.join(", ")})`;
    })
    .join("; ");
}

function description(settings: ToolSettings): string {
  const template = settings.templates.get(settings.defaultTemplate) as Template;
  const list = layoutList(template);
  const layouts =
    list.length <= MAX_LAYOUT_LIST
      ? `Layouts of the default template '${template.name}' (* = required slot): ${list}.`
      : "Call template_describe for the layouts and slots.";
  return (
    "Creates a deck and returns its deckId. Optionally applies a first batch of operations: " +
    "the deck is created only if the whole batch applies. The operation syntax is that of " +
    `deck_apply. ${layouts} Returns a short record of every created slide (id, index, ` +
    "layout, title, element counts) and diagnostics. Next: change it with deck_apply. Check " +
    "it with slide_list. Get a file with deck_export."
  );
}

export const deckCreate = defineTool({
  name: "deck_create",
  title: "Create a deck",
  description,
  action: "deck:create",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  input: Input,
  publish: publishOps,
  output: Output,
  async handler(args, env) {
    const { settings, context } = env;
    const name = args.template ?? settings.defaultTemplate;
    const template = requireTemplate(name, settings);
    let deck: Deck = createDeck({ size: template.size });
    let created: Created[] = [];
    let diagnostics: Parameters<typeof capDiagnostics>[0] = [];
    if (args.ops !== undefined && args.ops.length > 0) {
      const applied = apply(deck, args.ops as readonly Op[], {
        template,
        ...(settings.measurer === undefined ? {} : { measurer: settings.measurer }),
      });
      if (!applied.ok)
        operationFailed(applied.diagnostics, "The batch was rejected; no deck was created.");
      ({ deck, created } = applied.value);
      diagnostics = applied.diagnostics;
    }
    const record = await env.store.create({
      deck,
      ...(args.title === undefined ? {} : { title: args.title }),
      template: name,
      owner: context.principal.id,
      assets: [],
    });
    await env.deckChanged({
      type: "created",
      deckId: record.id,
      revision: record.revision,
      after: deck,
    });
    return fitMutationResult(
      {
        deckId: record.id,
        revision: 1 as const,
        template: name,
        slideCount: deck.slides.length,
        created,
        slides: slideSummaries(deck),
        ...capDiagnostics(diagnostics, settings.limits.maxDiagnostics),
      },
      settings.limits.maxResultChars,
    );
  },
});
