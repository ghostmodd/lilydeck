/**
 * `deck_list` (14-mcp.md). Every entry passes `authorize` with `deck:read` and the tool
 * `deck_list`; denied ones are left out. The server asks the store for pages until it has
 * `limit` allowed entries, at most five pages per call, asking for exactly as many as are
 * still missing; `nextCursor` is the cursor of the last page asked for.
 *
 * The answers of `authorize` are checked as in the pipeline (`checkDecision`): only `true`
 * and `{ allow: true }` let an entry in, anything not understood is `mcp/internal`.
 *
 * A cursor the store refuses with `mcp/invalid-arguments` gets a diagnostic at `/cursor`.
 *
 * `template` comes from the summary: `meta.template`, else the server default. A summary
 * carries no deck, so a `deck.template` that differs from `meta.template` is not seen here.
 */
import { z } from "zod";
import { ToolError } from "../errors.ts";
import { deepFreeze } from "../pipeline/arguments.ts";
import { checkDecision } from "../pipeline/callbacks.ts";
import type { RequestInfo } from "../types.ts";
import { defineTool } from "./contract.ts";
import { DeckIdArg } from "./support/schemas.ts";
import { deckTemplateName } from "./support/templates.ts";

/** Store pages asked for in one call at most. */
const MAX_PAGES = 5;

const Input = z.strictObject({
  cursor: z.string().min(1).max(1024).optional().describe("nextCursor of the previous page."),
  limit: z.number().int().min(1).max(50).optional().describe("Decks per page, 1–50. Default 20."),
});

const Output = z.strictObject({
  decks: z.array(
    z.strictObject({
      deckId: DeckIdArg,
      title: z.string().optional(),
      template: z.string(),
      slideCount: z.number().int().nonnegative(),
      revision: z.number().int().positive(),
      updatedAt: z.string(),
    }),
  ),
  nextCursor: z.string().optional(),
});

export const deckList = defineTool({
  name: "deck_list",
  title: "List decks",
  description:
    "Lists the decks you may read: id, title, template, slide count, revision, last change. " +
    "Paged: if nextCursor is present, call again with cursor = nextCursor to get more; a " +
    "page can be shorter than limit even when more decks follow. Next: slide_list for the map " +
    "of one.",
  action: "deck:list",
  annotations: { readOnlyHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  async handler(args, env) {
    const { settings, context } = env;
    const limit = args.limit ?? 20;
    const request: RequestInfo = Object.freeze({
      requestId: context.requestId,
      transport: context.transport,
      signal: context.signal,
    });
    const decks: z.output<typeof Output>["decks"] = [];
    let cursor = args.cursor;
    for (let page = 0; page < MAX_PAGES && decks.length < limit; page++) {
      const query = { ...(cursor === undefined ? {} : { cursor }), limit: limit - decks.length };
      const answer = await (page === 0 && cursor !== undefined
        ? env.store.list(query).catch(refusedCursor)
        : env.store.list(query));
      for (const summary of answer.decks) {
        const decision = checkDecision(
          await settings.authorize({
            principal: context.principal,
            action: "deck:read",
            tool: "deck_list",
            args,
            deckId: summary.id,
            deck: deepFreeze(structuredClone(summary)),
            request,
          }),
        );
        if (!decision.allow) continue;
        decks.push({
          deckId: summary.id,
          ...(summary.meta.title === undefined ? {} : { title: summary.meta.title }),
          template: deckTemplateName({}, summary.meta, settings),
          slideCount: summary.slideCount,
          revision: summary.revision,
          updatedAt: summary.meta.updatedAt,
        });
      }
      cursor = answer.nextCursor;
      if (cursor === undefined) break;
    }
    return cursor === undefined ? { decks } : { decks, nextCursor: cursor };
  },
});

/** The store's refusal of the agent's cursor, with a diagnostic at `/cursor`; other errors as is. */
function refusedCursor(error: unknown): never {
  if (!(error instanceof ToolError) || error.code !== "mcp/invalid-arguments") throw error;
  const known = error.diagnostics ?? [];
  if (known.some((d) => d.path === "/cursor")) throw error;
  throw new ToolError("mcp/invalid-arguments", error.message, {
    ...(error.data === undefined ? {} : { data: error.data }),
    diagnostics: [
      ...known,
      {
        code: "mcp/invalid-arguments",
        severity: "error",
        path: "/cursor",
        message: "Unknown cursor: start again without one.",
        data: { reason: "unknown-cursor" },
      },
    ],
  });
}
