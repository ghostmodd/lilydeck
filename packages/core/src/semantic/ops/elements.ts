import { appendPointer } from "../../diagnostics/pointer.ts";
import { FEATURES, type Element } from "../../features/index.ts";
import type { Batch } from "../batch.ts";
import { checkElementContent } from "./element_checks.ts";
import {
  IMMUTABLE_FIELDS,
  type AddElementOp,
  type RemoveElementOp,
  type UpdateElementOp,
} from "./schema.ts";

export function addElement(op: AddElementOp, batch: Batch, index: number, path: string): void {
  const found = batch.slide(op.slide, appendPointer(path, "slide"));
  if (found === undefined) return;
  const elements = found.slide.elements;
  const at = op.at ?? elements.length;
  if (!batch.position(at, elements.length, appendPointer(path, "at"))) return;
  const elementPath = appendPointer(path, "element");
  if (!batch.assets.refs(op.element, elementPath)) return;
  const element = batch.finish(op.element, (inner) => elementPath + inner);
  if (element === undefined) return;
  checkElementContent(element, batch, elementPath);
  elements.splice(at, 0, element);
  batch.record(index, { elements: [element.id] });
}

/**
 * Replaces top-level fields (04 "ElementPatch"): a value replaces the field, `null`
 * removes it. `id` and `type` are immutable; a field the element type does not have is
 * `op/invalid`; the merged element must pass the element schema.
 */
export function updateElement(
  op: UpdateElementOp,
  batch: Batch,
  _index: number,
  path: string,
): void {
  const found = batch.element(op.element, appendPointer(path, "element"));
  if (found === undefined) return;
  const setPath = appendPointer(path, "set");
  const { element } = found;
  const shape = FEATURES[element.type].schema.schema.shape as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...element };
  for (const [field, value] of Object.entries(op.set)) {
    const at = appendPointer(setPath, field);
    if ((IMMUTABLE_FIELDS as readonly string[]).includes(field)) {
      batch.report("op/immutable-field", `Field "${field}" cannot be changed.`, at, { field });
    } else if (!Object.hasOwn(shape, field)) {
      batch.report(
        "op/invalid",
        `An element of type ${element.type} has no field "${field}".`,
        at,
        {
          reason: "schema/unknown-field",
          field,
        },
      );
    } else if (value === null) {
      delete merged[field];
    } else {
      merged[field] = value;
    }
  }
  if (batch.failed()) return;
  const candidate = merged as Element;
  if (!batch.assets.refs(candidate, setPath)) return;
  const updated = batch.finish(candidate, (inner) => setPath + inner, element.id);
  if (updated === undefined) return;
  if (["text", "asset", "rows", "columns"].some((field) => field in op.set))
    checkElementContent(updated, batch, setPath);
  found.slide.elements[found.index] = updated;
}

export function removeElement(
  op: RemoveElementOp,
  batch: Batch,
  _index: number,
  path: string,
): void {
  const found = batch.element(op.element, appendPointer(path, "element"));
  if (found !== undefined) found.slide.elements.splice(found.index, 1);
}
