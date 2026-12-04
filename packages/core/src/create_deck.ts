import type { Size } from "./schema/common.ts";
import type { Deck } from "./schema/deck.ts";
import { DEFAULT_SLIDE_SIZE } from "./schema/limits.ts";
import { FORMAT_VERSION } from "./schema/version.ts";

export interface CreateDeckOptions {
  /** Slide size in points; 960×540 by default. Not validated: run `validate` on the result. */
  size?: Size;
}

/** An empty deck of the current format version (01-canonical.md, API). */
export function createDeck(options: CreateDeckOptions = {}): Deck {
  const size = options.size ?? DEFAULT_SLIDE_SIZE;
  return {
    version: FORMAT_VERSION,
    size: { w: size.w, h: size.h },
    assets: {},
    slides: [],
  };
}
