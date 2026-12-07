/**
 * `deck_delete` (14-mcp.md): removes the record and the assets of a deck and calls
 * `onDeckChange` with `before`. Files written by `deck_export` stay in the workspace.
 */
import { z } from "zod";
import { deckNotFound } from "../errors.ts";
import { defineTool } from "./contract.ts";
import { DeckIdArg } from "./support/schemas.ts";

const Input = z.strictObject({ deckId: DeckIdArg });

const Output = z.strictObject({ deckId: DeckIdArg, deleted: z.literal(true) });

export const deckDelete = defineTool({
  name: "deck_delete",
  title: "Delete a deck",
  description:
    "Deletes a deck with its pictures. It cannot be undone; exported files stay where they " +
    "are. Returns { deckId, deleted: true }.",
  action: "deck:delete",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  input: Input,
  output: Output,
  deckId: (args) => args.deckId,
  locks: true,
  async handler(args, env) {
    const record = await env.store.get(args.deckId);
    if (record === undefined || !(await env.store.delete(record.id))) {
      throw deckNotFound(args.deckId);
    }
    await env.deckChanged({
      type: "deleted",
      deckId: record.id,
      revision: record.revision,
      before: record.deck,
    });
    return { deckId: record.id, deleted: true as const };
  },
});
