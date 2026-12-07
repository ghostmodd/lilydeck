import type { Action, Authorize } from "../types.ts";

/** Actions that are not about one deck: allowed to everybody by `ownerPolicy`. */
const OPEN_ACTIONS: ReadonlySet<Action> = new Set(["info:read", "deck:create", "deck:list"]);

/** One reason for a foreign deck and a missing one: the agent cannot tell them apart. */
const REASON = "No deck with this id is available to you.";
const LIST_HINT = "No deck with this id is available to you; list decks with deck_list.";

const policy =
  (reason: string): Authorize =>
  ({ action, principal, deck }) =>
    OPEN_ACTIONS.has(action) || (deck !== undefined && deck.meta.owner === principal.id)
      ? true
      : { allow: false, reason };

/**
 * A deck is available only to its creator; creating, listing and the reference tools are
 * open to all (14-mcp.md, "Авторизация"). Without a deck summary the answer is "no": a
 * foreign deck and a missing one look the same and get the same reason. The default when
 * the host gives no `authorize`; with the single `anonymous` subject it forbids nothing.
 */
export function ownerPolicy(): Authorize {
  return policy(LIST_HINT);
}

/**
 * Internal: the policy of a server whose host gave no `authorize`. Its reason names
 * `deck_list` only while that tool is enabled.
 */
export function defaultPolicy(listEnabled: boolean): Authorize {
  return listEnabled ? ownerPolicy() : policy(REASON);
}
