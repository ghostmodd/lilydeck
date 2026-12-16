import { appendPointer } from "../../diagnostics/pointer.ts";
import type { Element, ElementType, ElementOfType } from "../../features/index.ts";
import type { TextBody } from "../../schema/text.ts";
import type { Batch } from "../batch.ts";

/** A text of an element, the box it is estimated in and the path of the text. */
interface TextBox {
  body: TextBody;
  box: { w: number; h: number };
  path: string;
}

type TextBoxes<T extends ElementType> = (element: ElementOfType<T>, path: string) => TextBox[];

/**
 * The texts of an element that canonical operations estimate (04-semantic.md), each in its
 * box. A type without text has no entry.
 */
export const TEXT_BOXES: { [T in ElementType]?: TextBoxes<T> } = {
  shape: (element, path) =>
    element.text === undefined ? [] : [{ body: element.text, box: element, path }],
  table(element, path) {
    // Each cell text against its merged rectangle; the row is a minimum height, so text
    // that does not fit makes the table taller than `h` (features/table.md).
    const span = (sizes: readonly number[], from: number, count: number | undefined) =>
      sizes.slice(from, from + (count ?? 1)).reduce((sum, size) => sum + size, 0);
    const heights = element.rows.map((row) => row.height);
    return element.rows.flatMap((row, r) =>
      row.cells.flatMap((cell, c) =>
        cell?.text === undefined
          ? []
          : [
              {
                body: cell.text,
                box: {
                  w: span(element.columns, c, cell.colSpan),
                  h: span(heights, r, cell.rowSpan),
                },
                path: appendPointer(path, "rows", r, "cells", c, "text"),
              },
            ],
      ),
    );
  },
};

/**
 * Other content checks of canonical operations, by element type: a picture with EXIF
 * orientation other than 1 added without rotation or flips gives
 * `image/orientation-uncompensated` (features/image.md, "Ориентация").
 * A type without such checks has no entry.
 */
type ElementCheck<T extends ElementType> = (
  element: ElementOfType<T>,
  batch: Batch,
  path: string,
) => void;

export const ELEMENT_OP_CHECKS: { [T in ElementType]?: ElementCheck<T> } = {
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

function textBoxes(element: Element, path: string): TextBox[] {
  const boxes = TEXT_BOXES[element.type] as TextBoxes<ElementType> | undefined;
  return boxes?.(element as never, path) ?? [];
}

/**
 * Checks the content of an added or changed element: every text is estimated and may give
 * `text/overflow` (the size never changes), then the check of its type runs. `previous` is
 * the element before `updateElement`: a text that did not fit it is reported only when its
 * fill ratio grew.
 */
export function checkElementContent(
  element: Element,
  batch: Batch,
  path: string,
  previous?: Element,
): void {
  const before = new Map(
    (previous === undefined ? [] : textBoxes(previous, path)).map(
      ({ body, box, path: at }) => [at, batch.text.ratio(body, box)] as const,
    ),
  );
  for (const { body, box, path: at } of textBoxes(element, path)) {
    batch.text.fit(body, box, undefined, at, before.get(at));
  }
  const check = ELEMENT_OP_CHECKS[element.type] as ElementCheck<ElementType> | undefined;
  check?.(element as never, batch, path);
}
