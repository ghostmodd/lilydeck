/**
 * `slide_list` (14-mcp.md): the map of a deck, one short record per slide, so that an agent
 * finds its way in a large deck without reading its text (decision M26). Paged under
 * `maxResultChars`; an `offset` past the end gives an empty page.
 */
import { z } from "zod";
import { deckNotFound } from "../errors.ts";
import { defineTool } from "./contract.ts";
import { fitPage } from "./support/page.ts";
import { DeckIdArg } from "./support/schemas.ts";
import { SlideSummaryOut, slideSummaries } from "./support/summary.ts";
import { deckTemplateName } from "./support/templates.ts";

const Input = z.strictObject({
  deckId: DeckIdArg,
  offset: z.number().int().nonnegative().optional().describe("First slide, from 0. Default 0."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe("Slides per page, 1–200. Default 200."),
});

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.number().int().positive(),
  title: z.string().optional(),
  template: z.string(),
  slideCount: z.number().int().nonnegative(),
  slides: z.array(SlideSummaryOut),
  nextOffset: z.number().int().positive().optional(),
});

export const slideList = defineTool({
  name: "slide_list",
  title: "List the slides of a deck",
  description:
    "Lists the slides of a deck in order, one short record each: id, index (position from " +
    "0), layout, title, number of elements by type, notes: true when the slide has speaker " +
    "notes, chars (the length of its outline). Call it first for a deck you did not build " +
    "in this conversation, and to check the order and the titles after changes. Then read " +
    "only the slides you need: deck_outline with slideIds. Paged: if nextOffset is present, " +
    "call again with offset = nextOffset.",
  action: "deck:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  async handler(args, env) {
    const record = await env.store.get(args.deckId);
    if (record === undefined) throw deckNotFound(args.deckId);
    const base = {
      deckId: record.id,
      revision: record.revision,
      ...(record.meta.title === undefined ? {} : { title: record.meta.title }),
      template: deckTemplateName(record.deck, record.meta, env.settings),
      slideCount: record.deck.slides.length,
    };
    return fitPage(
      slideSummaries(record.deck),
      {
        start: args.offset ?? 0,
        limit: args.limit ?? 200,
        maxChars: env.settings.limits.maxResultChars,
      },
      (slides, nextOffset) => ({
        ...base,
        slides,
        ...(nextOffset === undefined ? {} : { nextOffset }),
      }),
    );
  },
});
