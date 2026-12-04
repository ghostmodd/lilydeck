import type { Deck, Diagnostic, Severity, Slide } from "lilideck";
import type { ActionReport, Target } from "./types.ts";

export const SEVERITY_ORDER: readonly Severity[] = ["error", "warning", "info"];

export function groupBySeverity(
  diagnostics: readonly Diagnostic[],
): Record<Severity, Diagnostic[]> {
  const groups: Record<Severity, Diagnostic[]> = { error: [], warning: [], info: [] };
  for (const d of diagnostics) groups[d.severity].push(d);
  return groups;
}

/** The slide named by the hash (`#<slideId>`), else the first slide. */
export function slideFromHash(hash: string, deck: Deck): Slide | undefined {
  let id = "";
  try {
    id = decodeURIComponent(hash.replace(/^#/, ""));
  } catch {
    id = "";
  }
  return deck.slides.find((slide) => slide.id === id) ?? deck.slides[0];
}

export function slideOfElement(deck: Deck, element: string): Slide | undefined {
  return deck.slides.find((slide) => slide.elements.some((e) => e.id === element));
}

const DECK_PATH = /^\/slides\/(\d+)(?:\/elements\/(\d+))?(?:\/|$)/;
const OPS_PATH = /^\/(\d+)(?:\/|$)/;

/**
 * Where a diagnostic points: a deck path `/slides/i/elements/j/...` is resolved against
 * the current deck, whatever the action was (a batch also reports problems of the
 * resulting deck), a batch path `/N/...` through the slide or element its operation
 * names or created.
 */
export function resolveTarget(d: Diagnostic, report: ActionReport, deck: Deck): Target {
  const none: Target = { slide: undefined, element: undefined };
  if (d.path === undefined) return none;
  const deckMatch = DECK_PATH.exec(d.path);
  if (deckMatch) {
    const slide = deck.slides[Number(deckMatch[1])];
    const element = deckMatch[2] === undefined ? undefined : slide?.elements[Number(deckMatch[2])];
    return { slide: slide?.id, element: element?.id };
  }
  if (report.source === "deck") return none;
  const match = OPS_PATH.exec(d.path);
  if (!match) return none;
  const index = Number(match[1]);
  const op = report.ops?.[index];
  if (typeof op === "object" && op !== null) {
    if ("element" in op && typeof op.element === "string") {
      return { slide: slideOfElement(deck, op.element)?.id, element: op.element };
    }
    if ("slide" in op && typeof op.slide === "string")
      return { slide: op.slide, element: undefined };
  }
  const created = report.created?.find((c) => c.op === index);
  return { slide: created?.slide, element: created?.elements[0] };
}

/** Pretty JSON for the read-only tabs and the downloads. */
export function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
