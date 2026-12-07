/**
 * `slide_get` (14-mcp.md): the full canonical form of one slide, for precise edits with
 * canonical operations. An unknown slide is `mcp/slide-not-found`.
 */
import type { Slide } from "lilideck";
import { z } from "zod";
import { defineTool } from "./contract.ts";
import { readSlide } from "./support/slide.ts";
import { DeckIdArg, SlideIdArg, SlideOut } from "./support/schemas.ts";

const Input = z.strictObject({ deckId: DeckIdArg, slideId: SlideIdArg });

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.number().int().positive(),
  index: z.number().int().nonnegative(),
  slide: SlideOut,
});

export const slideGet = defineTool({
  name: "slide_get",
  title: "Get a slide",
  description:
    "Returns one slide in canonical form: every element with its id, geometry and style. " +
    "Use it before addElement, updateElement or removeElement in deck_apply. For slot " +
    "content deck_outline is enough.",
  action: "deck:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  async handler(args, env) {
    const { record, index } = await readSlide(env, args.deckId, args.slideId);
    return {
      deckId: record.id,
      revision: record.revision,
      index,
      slide: record.deck.slides[index] as Slide,
    };
  },
});
