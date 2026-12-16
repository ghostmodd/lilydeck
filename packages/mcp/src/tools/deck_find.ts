/**
 * `deck_find` (14-mcp.md): where a text occurs in a deck, so that an agent changes a fact
 * everywhere without reading the whole deck (decision M26). The places come from the core's
 * `texts`; the server only matches and cuts snippets. One match per place, paged under
 * `maxResultChars`.
 *
 * The query is matched as a regular expression built from its escaped words with `\s+`
 * between them and the flags `iu` (decision MI40): case and the kind of whitespace do not
 * matter, and the position of a match is a position in the original text.
 */
import { texts } from "lilydeck";
import { z } from "zod";
import { deckNotFound } from "../errors.ts";
import { defineTool } from "./contract.ts";
import { fitPage } from "./support/page.ts";
import { DeckIdArg } from "./support/schemas.ts";

/** Characters of the text kept on each side of a match. */
const CONTEXT = 40;

const Input = z.strictObject({
  deckId: DeckIdArg,
  query: z
    .string()
    .min(1)
    .max(200)
    .regex(/\S/, { message: "A query has at least one character that is not whitespace." })
    .describe("Text to find, 1–200 characters. Case and markup are ignored."),
  offset: z.number().int().nonnegative().optional().describe("First match, from 0. Default 0."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Matches per page, 1–100. Default 20."),
});

const Match = z.strictObject({
  slide: z.string(),
  index: z.number().int().nonnegative(),
  element: z.string().optional(),
  slot: z.string().optional(),
  path: z.string(),
  snippet: z.string(),
});

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  matches: z.array(Match),
  nextOffset: z.number().int().positive().optional(),
});

const SYNTAX = /[\\^$.*+?()[\]{}|]/g;

function queryPattern(query: string): RegExp {
  const words = query.trim().split(/\s+/);
  return new RegExp(words.map((word) => word.replace(SYNTAX, "\\$&")).join("\\s+"), "iu");
}

const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;
const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** The match with `CONTEXT` characters around it, on one line; `…` marks a cut. */
function snippet(text: string, start: number, length: number): string {
  let from = Math.max(0, start - CONTEXT);
  let to = Math.min(text.length, start + length + CONTEXT);
  // A cut never splits a surrogate pair.
  if (from > 0 && isLowSurrogate(text.charCodeAt(from))) from++;
  if (to < text.length && isHighSurrogate(text.charCodeAt(to - 1))) to--;
  const line = text.slice(from, to).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${line}${to < text.length ? "…" : ""}`;
}

export const deckFind = defineTool({
  name: "deck_find",
  title: "Find text in a deck",
  description:
    "Finds a text in a deck: slot text, shapes, table cells, chart titles, categories and " +
    "series names, picture alt text and speaker notes. Case and markup do not matter. " +
    "Returns one match per place: slide (id), index (its position from 0), element (id; " +
    "absent for speaker notes), slot, path (JSON Pointer of the place in the deck) and a " +
    "snippet; total counts the places in the whole deck. Use it to find every slide that " +
    "states a fact or a name, instead of reading the whole deck. Chart values are numbers, " +
    "not text: find a chart by a name in it. Paged: if nextOffset is present, call again " +
    "with the same query and offset = nextOffset.",
  action: "deck:read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  async handler(args, env) {
    const record = await env.store.get(args.deckId);
    if (record === undefined) throw deckNotFound(args.deckId);
    const pattern = queryPattern(args.query);
    const matches = texts(record.deck).flatMap((place) => {
      const found = pattern.exec(place.text);
      if (found === null) return [];
      return [
        {
          slide: place.slide,
          index: place.slideIndex,
          ...(place.element === undefined ? {} : { element: place.element }),
          ...(place.slot === undefined ? {} : { slot: place.slot }),
          path: place.path,
          snippet: snippet(place.text, found.index, found[0].length),
        },
      ];
    });
    const base = { deckId: record.id, revision: record.revision, total: matches.length };
    return fitPage(
      matches,
      {
        start: args.offset ?? 0,
        limit: args.limit ?? 20,
        maxChars: env.settings.limits.maxResultChars,
      },
      (page, nextOffset) => ({
        ...base,
        matches: page,
        ...(nextOffset === undefined ? {} : { nextOffset }),
      }),
    );
  },
});
