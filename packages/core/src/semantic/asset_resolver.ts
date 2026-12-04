import type { DiagnosticSink } from "../diagnostics/result.ts";
import { ElementSchema, type Element, type NewElement } from "../features/index.ts";
import type { AssetMeta } from "../schema/asset.ts";
import type { Deck } from "../schema/deck.ts";
import { collectReferences } from "../schema/walk.ts";

/**
 * Asset lookups of one batch (04-semantic.md, "Контекст"): the deck manifest first,
 * then `ApplyContext.assets`, whose entry is copied into the manifest on first use.
 */
export class AssetResolver {
  private readonly deck: Deck;
  private readonly context: Readonly<Record<string, AssetMeta>>;
  private readonly sink: DiagnosticSink;

  constructor(deck: Deck, context: Readonly<Record<string, AssetMeta>>, sink: DiagnosticSink) {
    this.deck = deck;
    this.context = context;
    this.sink = sink;
  }

  /** Metadata of asset `id`; reports `op/unknown-asset` at `path`. */
  meta(id: string, path: string): AssetMeta | undefined {
    const known = own(this.deck.assets, id) ?? own(this.context, id);
    if (known === undefined) {
      this.sink.add("op/unknown-asset", `No metadata for asset ${id} in the deck or the context.`, {
        path,
        data: { asset: id },
      });
      return undefined;
    }
    // `id` matched the asset id pattern (schema), so it is never `__proto__`.
    if (!Object.hasOwn(this.deck.assets, id)) this.deck.assets[id] = structuredClone(known);
    return known;
  }

  /** Resolves every asset reference of an element: what canonical operations add. */
  refs(element: Element | NewElement, path: string): boolean {
    let found = true;
    for (const ref of collectReferences(ElementSchema, element)) {
      if (ref.kind === "asset" && this.meta(ref.id, path + ref.path) === undefined) found = false;
    }
    return found;
  }
}

function own<T>(map: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}
