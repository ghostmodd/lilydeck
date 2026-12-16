import type { AssetMeta } from "lilydeck";
import type { DeckId } from "../../types.ts";
import type { ToolEnv } from "../contract.ts";

/**
 * The asset catalogue of a deck as `ApplyContext.assets` (14-mcp.md, `deck_apply`): the
 * metadata of every asset in the store, also of pictures no slide references yet.
 */
export async function assetCatalog(
  env: ToolEnv,
  deckId: DeckId,
): Promise<Record<string, AssetMeta>> {
  const refs = await env.store.listAssets(deckId);
  return Object.fromEntries(refs.map((ref) => [ref.id, ref.meta]));
}
