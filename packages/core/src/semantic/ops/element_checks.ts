import type { Element, ElementType, ElementOfType } from "../../features/index.ts";
import type { Batch } from "../batch.ts";

/**
 * Content checks of canonical operations, by element type (04-semantic.md):
 * text of a shape is estimated and may give `text/overflow` (the size never changes);
 * a picture with EXIF orientation other than 1 added without rotation or flips gives
 * `image/orientation-uncompensated` (features/image.md, "Ориентация").
 * A type without content checks has no entry.
 */
type ElementCheck<T extends ElementType> = (
  element: ElementOfType<T>,
  batch: Batch,
  path: string,
) => void;

export const ELEMENT_OP_CHECKS: { [T in ElementType]?: ElementCheck<T> } = {
  shape(element, batch, path) {
    if (element.text !== undefined) batch.text.fit(element.text, element, undefined, path);
  },
  image(element, batch, path) {
    const orientation = batch.deck.assets[element.asset]?.orientation ?? 1;
    const compensated =
      (element.rotation ?? 0) !== 0 || element.flipH === true || element.flipV === true;
    if (orientation !== 1 && !compensated) {
      batch.report(
        "image/orientation-uncompensated",
        `The picture has EXIF orientation ${orientation} but no rotation or flip.`,
        path,
        { orientation },
      );
    }
  },
};

export function checkElementContent(element: Element, batch: Batch, path: string): void {
  const check = ELEMENT_OP_CHECKS[element.type] as ElementCheck<ElementType> | undefined;
  check?.(element as never, batch, path);
}
