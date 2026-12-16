/**
 * The deck record and the position of one slide, for `slide_get` and `slide_render`
 * (14-mcp.md): a missing deck is `mcp/deck-not-found`, a slide the deck does not have is
 * `mcp/slide-not-found`, also for a slide named in `slideIds` of `deck_outline`.
 */
import { deckNotFound, ToolError } from "../../errors.ts";
import type { DeckId, DeckRecord } from "../../types.ts";
import type { ToolEnv } from "../contract.ts";

/** `mcp/slide-not-found` with the one message every tool uses. */
export function slideNotFound(deckId: DeckId, slideId: string): ToolError {
  return new ToolError("mcp/slide-not-found", `Deck '${deckId}' has no slide '${slideId}'.`, {
    data: { slideId },
  });
}

export async function readSlide(
  env: ToolEnv,
  deckId: DeckId,
  slideId: string,
): Promise<{ record: DeckRecord; index: number }> {
  const record = await env.store.get(deckId);
  if (record === undefined) throw deckNotFound(deckId);
  const index = record.deck.slides.findIndex((slide) => slide.id === slideId);
  if (index < 0) throw slideNotFound(deckId, slideId);
  return { record, index };
}
