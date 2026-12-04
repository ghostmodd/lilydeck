import { appendPointer } from "../../diagnostics/pointer.ts";
import type { Slide } from "../../schema/deck.ts";
import type { Batch } from "../batch.ts";
import { buildSlide } from "./build_slide.ts";
import type {
  AddSlideOp,
  MoveSlideOp,
  RemoveSlideOp,
  ReplaceSlideOp,
  UpdateSlideOp,
} from "./schema.ts";

export function addSlide(op: AddSlideOp, batch: Batch, index: number, path: string): void {
  const slides = batch.deck.slides;
  const at = op.at ?? slides.length;
  if (!batch.position(at, slides.length, appendPointer(path, "at"))) return;
  const use = batch.useTemplate(path);
  if (use === undefined) return;
  const id = batch.ids.slide();
  const content = buildSlide(batch, use.template, use.theme, op.layout, op.slots ?? {}, path);
  if (content === undefined) return;
  const slide: Slide = { id, ...content };
  if (op.notes !== undefined) slide.notes = op.notes;
  slides.splice(at, 0, slide);
  batch.record(index, { slide: id, elements: content.elements.map((e) => e.id) });
}

export function replaceSlide(op: ReplaceSlideOp, batch: Batch, index: number, path: string): void {
  const found = batch.slide(op.slide, appendPointer(path, "slide"));
  if (found === undefined) return;
  const use = batch.useTemplate(path);
  if (use === undefined) return;
  const content = buildSlide(batch, use.template, use.theme, op.layout, op.slots ?? {}, path);
  if (content === undefined) return;
  const slide: Slide = { id: found.slide.id, ...content };
  const notes = op.notes ?? found.slide.notes;
  if (notes !== undefined) slide.notes = notes;
  batch.deck.slides[found.index] = slide;
  batch.record(index, { elements: content.elements.map((e) => e.id) });
}

export function removeSlide(op: RemoveSlideOp, batch: Batch, _index: number, path: string): void {
  const found = batch.slide(op.slide, appendPointer(path, "slide"));
  if (found !== undefined) batch.deck.slides.splice(found.index, 1);
}

export function moveSlide(op: MoveSlideOp, batch: Batch, _index: number, path: string): void {
  const found = batch.slide(op.slide, appendPointer(path, "slide"));
  if (found === undefined) return;
  const slides = batch.deck.slides;
  if (!batch.position(op.to, slides.length - 1, appendPointer(path, "to"))) return;
  slides.splice(found.index, 1);
  slides.splice(op.to, 0, found.slide);
}

export function updateSlide(op: UpdateSlideOp, batch: Batch, _index: number, path: string): void {
  const found = batch.slide(op.slide, appendPointer(path, "slide"));
  if (found === undefined) return;
  const { background, notes } = op.set;
  if (background !== undefined) {
    if ("image" in background) {
      const at = appendPointer(path, "set", "background", "image");
      if (batch.assets.meta(background.image, at) === undefined) return;
    }
    found.slide.background = background;
  }
  if (notes === null) delete found.slide.notes;
  else if (notes !== undefined) found.slide.notes = notes;
}
