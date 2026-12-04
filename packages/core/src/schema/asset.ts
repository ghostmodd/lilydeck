import { z } from "zod";
import { positiveInt } from "./primitives.ts";

/** Metadata of an asset, computed from its cleaned bytes (02-assets.md). */
export const AssetMetaSchema = z.strictObject({
  type: z.enum(["image/png", "image/jpeg", "image/gif"]),
  /** Size of the cleaned file in bytes. */
  bytes: positiveInt(),
  /** Pixel width and height as stored in the file. */
  width: positiveInt(),
  height: positiveInt(),
  /** EXIF orientation 2–8; absence means 1. */
  orientation: z.literal([2, 3, 4, 5, 6, 7, 8]).exactOptional(),
});

export type AssetMeta = z.infer<typeof AssetMetaSchema>;
