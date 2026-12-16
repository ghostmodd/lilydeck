/**
 * The template of a deck (14-mcp.md, "Модель состояния"): the first name given among
 * `deck.template`, `meta.template` and the server's default template. `apply` gets the
 * server template of that name; if the server has none, `apply` runs without a template
 * and semantic operations get `op/template-required` from the core.
 */
import type { Deck } from "lilydeck";
import type { Template } from "lilydeck/semantic";
import { ToolError } from "../../errors.ts";
import type { DeckMeta } from "../../types.ts";
import type { ToolSettings } from "../contract.ts";

/** Name of the template of a deck; always a string, possibly unknown to the server. */
export function deckTemplateName(
  deck: Pick<Deck, "template">,
  meta: Pick<DeckMeta, "template">,
  settings: ToolSettings,
): string {
  return deck.template ?? meta.template ?? settings.defaultTemplate;
}

/** The server template of the deck, or `undefined` when the server has none of that name. */
export function deckTemplate(
  deck: Pick<Deck, "template">,
  meta: Pick<DeckMeta, "template">,
  settings: ToolSettings,
): Template | undefined {
  return settings.templates.get(deckTemplateName(deck, meta, settings));
}

/** A template named in the arguments; an unknown name is `mcp/template-not-found`. */
export function requireTemplate(name: string, settings: ToolSettings): Template {
  const template = settings.templates.get(name);
  if (template === undefined) {
    throw new ToolError("mcp/template-not-found", `The server has no template '${name}'.`, {
      data: { template: name, available: [...settings.templates.keys()] },
    });
  }
  return template;
}
