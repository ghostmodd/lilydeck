/**
 * Handlers of the nine operations (04-semantic.md, "Операции"), keyed by `op`. A handler
 * reports problems through the batch and leaves the deck untouched when it fails.
 */
import type { Batch } from "../batch.ts";
import { addElement, removeElement, updateElement } from "./elements.ts";
import type { OpName, OpOf } from "./schema.ts";
import { setSlot } from "./set_slot.ts";
import { addSlide, moveSlide, removeSlide, replaceSlide, updateSlide } from "./slides.ts";

export type OpHandler<N extends OpName> = (
  op: OpOf<N>,
  batch: Batch,
  index: number,
  path: string,
) => void;

export const OP_HANDLERS: { readonly [N in OpName]: OpHandler<N> } = {
  addSlide,
  replaceSlide,
  removeSlide,
  moveSlide,
  setSlot,
  updateSlide,
  addElement,
  updateElement,
  removeElement,
};
