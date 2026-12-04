import { z } from "zod";
import {
  DEFAULT_ASSET_LIMITS,
  verifyAssetBytes,
  type AssetLimits,
  type AssetStore,
} from "../assets/index.ts";
import { pointer } from "../diagnostics/pointer.ts";
import { createSink, fail } from "../diagnostics/result.ts";
import type { Result } from "../diagnostics/types.ts";
import { orderEntries, writeZip, type ZipWriteEntry } from "../internal/zip/index.ts";
import { normalize } from "../normalize.ts";
import type { Deck } from "../schema/deck.ts";
import { parseLimits } from "../schema/limit_options.ts";
import { parseOptions, requireStore } from "../schema/options.ts";
import { validate } from "../validate.ts";
import { assetEntryName, DECK_ENTRY } from "./layout.ts";

export interface PackBundleOptions {
  /**
   * Limits of the gate the store was created with; the asset bytes are verified with them
   * (02-assets.md, "Сверка с байтами"). Default `DEFAULT_ASSET_LIMITS`.
   */
  assetLimits?: Partial<AssetLimits>;
}

/** `PackBundleOptions` checked like any input (`schema/options.ts`). */
const PackBundleOptionsSchema = z.strictObject({ assetLimits: z.unknown().optional() });

const utf8 = new TextEncoder();

/**
 * Packs a deck and its assets into a `.lilideck` container (02-assets.md, "Контейнер
 * .lilideck"). The deck is validated first and written in normal form; only assets of the
 * normalized manifest are written, each checked against the manifest with
 * `options.assetLimits`. A missing asset is `asset/missing`. Same input gives the same
 * bytes. Never throws on input. Invalid options are `schema/*` diagnostics with
 * `data.source = "options"`; options that are neither `undefined` nor an object reject with
 * `TypeError` (caller bug). An exception of `store.get` is not caught (decisions I82).
 */
export async function packBundle(
  deck: Deck,
  store: AssetStore,
  options?: PackBundleOptions,
): Promise<Result<Uint8Array>> {
  requireStore("packBundle", store);
  const checked = parseOptions("packBundle", PackBundleOptionsSchema, options);
  if (!checked.ok) return fail(checked.diagnostics);
  const limits = parseLimits(DEFAULT_ASSET_LIMITS, checked.value.assetLimits, ["assetLimits"]);
  if (!limits.ok) return limits;
  const validated = validate(deck);
  if (!validated.ok) return validated;
  const sink = createSink();
  // A loop, not a spread: a large deck can carry more warnings than a call takes arguments.
  for (const d of validated.diagnostics) sink.push(d);
  const normalized = normalize(validated.value);

  const entries: ZipWriteEntry[] = [
    { name: DECK_ENTRY, data: utf8.encode(JSON.stringify(normalized)), compress: true },
  ];
  for (const [id, meta] of Object.entries(normalized.assets)) {
    const bytes = await store.get(id);
    if (bytes === undefined) {
      sink.add("asset/missing", `Asset ${id} is not in the store.`, {
        path: pointer("assets", id),
      });
      continue;
    }
    sink.pushAll(await verifyAssetBytes(id, meta, bytes, { limits: limits.value }));
    entries.push({ name: assetEntryName(id, meta.type), data: bytes, compress: false });
  }
  if (sink.hasErrors()) return fail([...sink.diagnostics]);
  return sink.result(writeZip(orderEntries(entries, [DECK_ENTRY])));
}
