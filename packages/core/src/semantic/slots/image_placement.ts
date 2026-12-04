import type { AssetMeta } from "../../schema/asset.ts";

/** A rectangle in points. */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Crop {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Geometry fields of an image element placed in a slot. */
export interface Placement extends Frame {
  rotation: number;
  flipH: boolean;
  crop: Crop;
}

interface Orientation {
  rotation: number;
  flipH: boolean;
  /** The picture shows `height × width` on screen. */
  swap: boolean;
  /** Element crop from the screen crop `(L, T, R, B)`. */
  crop(screen: Crop): Crop;
}

/** features/image.md, "Ориентация": EXIF orientation → element fields. */
export const ORIENTATIONS: Readonly<Record<number, Orientation>> = {
  1: { rotation: 0, flipH: false, swap: false, crop: ({ l, t, r, b }) => ({ l, t, r, b }) },
  2: { rotation: 0, flipH: true, swap: false, crop: ({ l, t, r, b }) => ({ l: r, t, r: l, b }) },
  3: {
    rotation: 180,
    flipH: false,
    swap: false,
    crop: ({ l, t, r, b }) => ({ l: r, t: b, r: l, b: t }),
  },
  4: { rotation: 180, flipH: true, swap: false, crop: ({ l, t, r, b }) => ({ l, t: b, r, b: t }) },
  5: {
    rotation: 270,
    flipH: true,
    swap: true,
    crop: ({ l, t, r, b }) => ({ l: t, t: l, r: b, b: r }),
  },
  6: {
    rotation: 90,
    flipH: false,
    swap: true,
    crop: ({ l, t, r, b }) => ({ l: t, t: r, r: b, b: l }),
  },
  7: {
    rotation: 90,
    flipH: true,
    swap: true,
    crop: ({ l, t, r, b }) => ({ l: b, t: r, r: t, b: l }),
  },
  8: {
    rotation: 270,
    flipH: false,
    swap: true,
    crop: ({ l, t, r, b }) => ({ l: b, t: l, r: t, b: r }),
  },
};

const NO_CROP: Crop = { l: 0, t: 0, r: 0, b: 0 };

/**
 * Places a picture in a slot frame (features/image.md, "Размещение в слоте"):
 * `contain` keeps the whole picture centered in the frame; `cover` fills the frame and
 * crops the excess evenly. The screen frame and crop are then turned into element fields
 * by the orientation table. Values are not rounded; `normalize` does that.
 */
export function placeInSlot(
  slot: Frame,
  mode: "contain" | "cover",
  meta: Pick<AssetMeta, "width" | "height" | "orientation">,
): Placement {
  const orientation = ORIENTATIONS[meta.orientation ?? 1] as Orientation;
  const a = orientation.swap ? meta.height / meta.width : meta.width / meta.height;
  const slotRatio = slot.w / slot.h;
  let screen: Frame = { x: slot.x, y: slot.y, w: slot.w, h: slot.h };
  let crop: Crop = NO_CROP;
  if (mode === "contain") {
    const bw = a > slotRatio ? slot.w : slot.h * a;
    const bh = a > slotRatio ? slot.w / a : slot.h;
    screen = { x: slot.x + (slot.w - bw) / 2, y: slot.y + (slot.h - bh) / 2, w: bw, h: bh };
  } else if (a > slotRatio) {
    const cut = (1 - slotRatio / a) / 2;
    crop = { l: cut, t: 0, r: cut, b: 0 };
  } else {
    const cut = (1 - a / slotRatio) / 2;
    crop = { l: 0, t: cut, r: 0, b: cut };
  }
  const frame: Frame = orientation.swap
    ? {
        x: screen.x + (screen.w - screen.h) / 2,
        y: screen.y + (screen.h - screen.w) / 2,
        w: screen.h,
        h: screen.w,
      }
    : screen;
  return {
    ...frame,
    rotation: orientation.rotation,
    flipH: orientation.flipH,
    crop: orientation.crop(crop),
  };
}
