/**
 * `slide_get` (14-mcp.md): the full canonical form of one slide, for precise edits with
 * canonical operations; with `elementIds`, only the named elements of it (decision M26).
 * An unknown slide is `mcp/slide-not-found`, an element the slide does not have is
 * `mcp/element-not-found`.
 */
import { ElementIdSchema, type Slide } from "lilydeck";
import { z } from "zod";
import { ToolError } from "../errors.ts";
import { defineTool } from "./contract.ts";
import { readSlide } from "./support/slide.ts";
import { DeckIdArg, SlideIdArg, SlideOut } from "./support/schemas.ts";

const Input = z.strictObject({
  deckId: DeckIdArg,
  slideId: SlideIdArg,
  elementIds: z
    .array(ElementIdSchema)
    .min(1)
    .max(100)
    .optional()
    .describe("Return only these elements of the slide. Default: every element."),
});

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.number().int().positive(),
  index: z.number().int().nonnegative(),
  slide: SlideOut,
  elementsOmitted: z.number().int().positive().optional(),
});

export const slideGet = defineTool({
  name: "slide_get",
  title: "Get a slide",
  description:
    "Returns one slide in canonical form: every element with its id, geometry and style. " +
    "Use it before addElement, updateElement or removeElement in deck_apply. Pass " +
    "elementIds to get only those elements, for example the table whose rows you will " +
    "change. For slot content deck_outline is enough.",
  action: "deck:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  async handler(args, env) {
    const { record, index } = await readSlide(env, args.deckId, args.slideId);
    const slide = record.deck.slides[index] as Slide;
    const base = { deckId: record.id, revision: record.revision, index };
    if (args.elementIds === undefined) return { ...base, slide };
    const wanted = new Set(args.elementIds);
    const elements = slide.elements.filter((element) => wanted.has(element.id));
    const found = new Set(elements.map((element) => element.id));
    const unknown = args.elementIds.find((id) => !found.has(id));
    if (unknown !== undefined) {
      throw new ToolError(
        "mcp/element-not-found",
        `Slide '${slide.id}' has no element '${unknown}'.`,
        { data: { elementId: unknown } },
      );
    }
    const omitted = slide.elements.length - elements.length;
    return {
      ...base,
      slide: { ...slide, elements },
      ...(omitted === 0 ? {} : { elementsOmitted: omitted }),
    };
  },
});
