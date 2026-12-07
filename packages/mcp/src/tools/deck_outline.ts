/**
 * `deck_outline` (14-mcp.md): the main way to read a deck, one page at a time. Slides are
 * added to the page one by one while the result fits in `maxResultChars`; a page has at
 * least one slide, and a slide that does not fit even alone becomes `{ id, omitted: true }`
 * (at the start of a page; slides that fit may follow it) so the agent can read the rest. `assets` holds only the assets of the page's slides. An
 * `offset` past the end gives an empty page.
 */
import { outline, type OutlineSlide } from "lilideck";
import { z } from "zod";
import { deckNotFound } from "../errors.ts";
import { defineTool } from "./contract.ts";
import { referencedAssets } from "./support/outline.ts";
import { AssetsOut, DeckIdArg, OutlineSlideOut, SizeOut } from "./support/schemas.ts";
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
    .describe("Slides per page, 1–200. Default 50."),
});

const OmittedSlide = z.strictObject({ id: z.string(), omitted: z.literal(true) });

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.number().int().positive(),
  title: z.string().optional(),
  template: z.string(),
  size: SizeOut,
  slideCount: z.number().int().nonnegative(),
  assets: AssetsOut,
  slides: z.array(z.union([OmittedSlide, OutlineSlideOut])),
  nextOffset: z.number().int().positive().optional(),
});

type Page = z.output<typeof Output>;

export const deckOutline = defineTool({
  name: "deck_outline",
  title: "Read a deck outline",
  description:
    "Reads a deck as an outline: per slide its id, layout, slot values in the syntax of " +
    "setSlot and the other elements, without geometry. Paged: if nextOffset is present, " +
    "call again with offset = nextOffset; a page can be shorter than limit. A slide too " +
    "large for one page comes as { id, omitted: true }. Read it with slide_get. Use slide " +
    "ids from here in deck_apply operations.",
  action: "deck:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  async handler(args, env) {
    const record = await env.store.get(args.deckId);
    if (record === undefined) throw deckNotFound(args.deckId);
    const full = outline(record.deck);
    const start = args.offset ?? 0;
    const end = Math.min(full.slides.length, start + (args.limit ?? 50));
    const base = {
      deckId: record.id,
      revision: record.revision,
      ...(record.meta.title === undefined ? {} : { title: record.meta.title }),
      template: deckTemplateName(record.deck, record.meta, env.settings),
      size: full.size,
      slideCount: full.slides.length,
    };
    const max = env.settings.limits.maxResultChars;
    const page = (slides: Page["slides"], next: number): Page => ({
      ...base,
      assets: referencedAssets(full.assets, slides),
      slides,
      ...(next < full.slides.length ? { nextOffset: next } : {}),
    });
    const fits = (value: Page) => JSON.stringify(value).length <= max;

    if (start >= full.slides.length) return { ...base, assets: {}, slides: [] };
    const slides: Page["slides"] = [];
    let result = page(slides, start);
    for (let index = start; index < end; index++) {
      const slide = full.slides[index] as OutlineSlide;
      const candidate = page([...slides, slide], index + 1);
      if (fits(candidate)) {
        slides.push(slide);
        result = candidate;
        continue;
      }
      if (slides.length > 0) break;
      // The first slide does not fit even alone.
      slides.push({ id: slide.id, omitted: true });
      result = page(slides, index + 1);
    }
    return result;
  },
});
