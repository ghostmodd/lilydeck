/**
 * `deck_outline` (14-mcp.md): the text and data of slides, one page at a time. `slideIds`
 * narrows the read to the named slides, in deck order, and `offset` and `limit` then count
 * inside that selection; `notes: false` leaves speaker notes out (decision M26). Slides are
 * added to the page one by one while the result fits in `maxResultChars`; a page has at
 * least one slide, and a slide that does not fit even alone becomes `{ id, omitted: true }`
 * (at the start of a page; slides that fit may follow it) so the agent can read the rest.
 * `assets` holds only the assets of the page's slides. An `offset` past the end gives an
 * empty page.
 */
import { SlideIdSchema, outline, type OutlineSlide } from "lilydeck";
import { z } from "zod";
import { deckNotFound } from "../errors.ts";
import { defineTool } from "./contract.ts";
import { referencedAssets } from "./support/outline.ts";
import { AssetsOut, DeckIdArg, OutlineSlideOut, SizeOut } from "./support/schemas.ts";
import { slideNotFound } from "./support/slide.ts";
import { deckTemplateName } from "./support/templates.ts";

const Input = z.strictObject({
  deckId: DeckIdArg,
  slideIds: z
    .array(SlideIdSchema)
    .min(1)
    .max(200)
    .optional()
    .describe("Read only these slides, in deck order. Default: every slide."),
  notes: z.boolean().optional().describe("false leaves speaker notes out. Default true."),
  offset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("First slide of the page, from 0, counted among slideIds when given. Default 0."),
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

const withoutNotes = ({ notes: _notes, ...slide }: OutlineSlide): OutlineSlide => slide;

export const deckOutline = defineTool({
  name: "deck_outline",
  title: "Read a deck outline",
  description:
    "Reads slides as an outline: per slide its id, layout, slot values in the syntax of " +
    "setSlot and the other elements, without geometry. Pass slideIds to read only those " +
    "slides. Without it the whole deck is read, page by page. For a large deck call " +
    "slide_list first and read only the slides you need. Paged: if nextOffset is present, " +
    "call again with the same arguments and offset = nextOffset; a page can be shorter " +
    "than limit. A slide too large for one page comes as { id, omitted: true }. Read it " +
    "with slide_get. Use slide ids from here in deck_apply operations.",
  action: "deck:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  async handler(args, env) {
    const record = await env.store.get(args.deckId);
    if (record === undefined) throw deckNotFound(args.deckId);
    const full = outline(record.deck);
    let selected = full.slides;
    if (args.slideIds !== undefined) {
      const known = new Set(full.slides.map((slide) => slide.id));
      const unknown = args.slideIds.find((id) => !known.has(id));
      if (unknown !== undefined) throw slideNotFound(record.id, unknown);
      const wanted = new Set(args.slideIds);
      selected = full.slides.filter((slide) => wanted.has(slide.id));
    }
    if (args.notes === false) selected = selected.map(withoutNotes);
    const start = args.offset ?? 0;
    const end = Math.min(selected.length, start + (args.limit ?? 50));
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
      ...(next < selected.length ? { nextOffset: next } : {}),
    });
    const fits = (value: Page) => JSON.stringify(value).length <= max;

    if (start >= selected.length) return { ...base, assets: {}, slides: [] };
    const slides: Page["slides"] = [];
    let result = page(slides, start);
    for (let index = start; index < end; index++) {
      const slide = selected[index] as OutlineSlide;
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
