import type { ImageFormat } from "./format.ts";
import { GIF_FORMAT } from "./gif/gif.ts";
import { JPEG_FORMAT } from "./jpeg/jpeg.ts";
import { PNG_FORMAT } from "./png/png.ts";

/** Registry of accepted image formats (02-assets.md, "Ворота", step 2). */
export const IMAGE_FORMATS: readonly ImageFormat[] = [PNG_FORMAT, JPEG_FORMAT, GIF_FORMAT];

/** The format whose signature starts `bytes`; the file name and declared type are ignored. */
export function detectFormat(bytes: Uint8Array): ImageFormat | undefined {
  return IMAGE_FORMATS.find((format) => format.matches(bytes));
}
