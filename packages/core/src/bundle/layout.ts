import { assetExtension, IMAGE_FORMATS, type ImageFormat } from "../assets/index.ts";
import type { AssetMeta } from "../schema/asset.ts";
import { ASSET_ID_PATTERN } from "../schema/primitives.ts";

/** Entry names of the `.lilideck` container (02-assets.md, "Контейнер .lilideck"). */
export const DECK_ENTRY = "deck.json";
const ASSET_DIR = "assets/";

export function assetEntryName(id: string, type: AssetMeta["type"]): string {
  return `${ASSET_DIR}${id}.${assetExtension(type)}`;
}

/** `assets/<AssetId>.<ext>` split into id and extension; undefined for any other name. */
export function parseAssetEntryName(
  name: string,
): { id: string; extension: ImageFormat["extension"] } | undefined {
  if (!name.startsWith(ASSET_DIR)) return undefined;
  const [id, extension, ...rest] = name.slice(ASSET_DIR.length).split(".");
  if (rest.length > 0 || id === undefined || !ASSET_ID_PATTERN.test(id)) return undefined;
  const format = IMAGE_FORMATS.find((f) => f.extension === extension);
  return format === undefined ? undefined : { id, extension: format.extension };
}
