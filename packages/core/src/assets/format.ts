import type { AssetMeta } from "../schema/asset.ts";

/**
 * Contract of one image format walker (02-assets.md, "Ворота", steps 3–6). One module per
 * format implements it; the gate reaches them only through the `IMAGE_FORMATS` registry.
 * Walkers never throw on hostile bytes: every problem is a `WalkResult` failure.
 */
export interface ImageFormat {
  readonly type: AssetMeta["type"];
  /** File extension used in `.lilideck` and pptx part names. */
  readonly extension: "png" | "jpg" | "gif";
  /** Step 2: true if the file starts with the format signature. */
  matches(bytes: Uint8Array): boolean;
  /** Step 3: walks the blocks up to the end-of-image marker. Pixels are not decoded. */
  walk(bytes: Uint8Array): WalkResult;
}

export type WalkResult = { ok: true; image: WalkedImage } | { ok: false; problem: string };

export interface WalkedImage {
  /** Step 4: pixel size as written in the file (IHDR, SOF, logical screen descriptor). */
  readonly width: number;
  readonly height: number;
  /**
   * Largest area a decoder may allocate. Equal to `width × height` except for GIF frames
   * that reach past the logical screen; the pixel limits are checked against both.
   */
  readonly canvas: { readonly width: number; readonly height: number };
  /** Steps 5–6: the cleaned file, what was removed and the EXIF orientation it keeps. */
  clean(): CleanedImage;
}

export interface CleanedImage {
  /** A new array; never a view of the input. */
  readonly bytes: Uint8Array;
  readonly removed: readonly RemovedMetadata[];
  readonly orientation: Orientation | undefined;
}

export type Orientation = NonNullable<AssetMeta["orientation"]>;

/** Items of `data.removed` of `asset/metadata-removed` (02-assets.md, "Чистка"). */
export type RemovedMetadata =
  | "exif-gps"
  | "exif-thumbnail"
  /**
   * An EXIF block removed whole: its directories cannot be walked or are over the work cap,
   * or it is a PNG text raw profile (`Raw profile type exif`/`APP1`).
   */
  | "exif"
  | "xmp"
  | "xmp-extended"
  | "photoshop"
  | "mpf"
  | "trailing-data";

/** Collects removed items once each, in order of discovery. */
export function removedList(): { add(item: RemovedMetadata): void; items: RemovedMetadata[] } {
  const items: RemovedMetadata[] = [];
  return {
    items,
    add(item) {
      if (!items.includes(item)) items.push(item);
    },
  };
}

/**
 * Most blocks (PNG chunks, JPEG segments, GIF blocks) one file may have; more is
 * `asset/corrupt` (S-L3). Real files stay far below: ICC and extended XMP split into
 * 64 KiB pieces, a few frames' worth of GIF blocks. Without the cap a flood of two- or
 * three-byte blocks costs one record per block, tens of times the input size.
 */
export const MAX_BLOCKS = 262_144;

export function corrupt(problem: string): WalkResult {
  return { ok: false, problem };
}
