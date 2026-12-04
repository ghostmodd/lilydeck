/**
 * Group flattening (05-import.md, "Группы"): maps a box from a group's child coordinate
 * space to its parent's space. Flip is applied before rotation, as for a single shape.
 */
import { PRECISION } from "../schema/limits.ts";
import { roundToStep } from "../schema/primitives.ts";
import type { PlacedBox } from "./contract.ts";

export interface GroupFrame {
  /** The group's own box and transform in its parent's space. */
  readonly box: PlacedBox;
  /** `a:chOff`, `a:chExt`: the child coordinate system. */
  readonly child: { x: number; y: number; w: number; h: number };
}

export function placeInGroup(box: PlacedBox, frame: GroupFrame): PlacedBox {
  const group = frame.box;
  const sx = frame.child.w > 0 ? group.w / frame.child.w : 1;
  const sy = frame.child.h > 0 ? group.h / frame.child.h : 1;
  const w = box.w * sx;
  const h = box.h * sy;
  let cx = group.x + (box.x - frame.child.x) * sx + w / 2;
  let cy = group.y + (box.y - frame.child.y) * sy + h / 2;
  const gcx = group.x + group.w / 2;
  const gcy = group.y + group.h / 2;
  let { rotation, flipH, flipV } = box;
  if (group.flipH) {
    cx = 2 * gcx - cx;
    flipH = !flipH;
    rotation = -rotation;
  }
  if (group.flipV) {
    cy = 2 * gcy - cy;
    flipV = !flipV;
    rotation = -rotation;
  }
  if (group.rotation !== 0) {
    const radians = (group.rotation * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const dx = cx - gcx;
    const dy = cy - gcy;
    cx = gcx + dx * cos - dy * sin;
    cy = gcy + dx * sin + dy * cos;
    rotation += group.rotation;
  }
  return { x: cx - w / 2, y: cy - h / 2, w, h, rotation, flipH, flipV };
}

/** Rounds to the canonical precision and brings the rotation into `[0, 360)`. */
export function roundBox(box: PlacedBox): PlacedBox {
  const step = PRECISION.hundredths;
  let rotation = roundToStep(((box.rotation % 360) + 360) % 360, step);
  if (rotation >= 360) rotation = 0;
  return {
    x: roundToStep(box.x, step),
    y: roundToStep(box.y, step),
    w: roundToStep(box.w, step),
    h: roundToStep(box.h, step),
    rotation,
    flipH: box.flipH,
    flipV: box.flipV,
  };
}
