import { appendPointer, parsePointer } from "../../diagnostics/pointer.ts";
import { FEATURES, type Element } from "../../features/index.ts";
import { PROTO_KEY } from "../../schema/safe_record.ts";
import { isRecord } from "../../schema/walk.ts";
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

/** One entry of `set`: its key, the place it changes as segments inside the element, the value. */
interface Edit {
  key: string;
  segments: string[];
  value: unknown;
}

/** An array index of a pointer: decimal without leading zeros (RFC 6901). */
const INDEX = /^(0|[1-9]\d*)$/;

/**
 * Changes fields of an element (04 "ElementPatch"). A key without `/` replaces a
 * top-level field, a key with `/` is a JSON Pointer to one place inside the element;
 * `null` removes an optional field. `id` and `type` are immutable; a field the element
 * type does not have is `op/invalid`; the merged element must pass the element schema.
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
  const edits = readEdits(op, element.type, batch, setPath);
  if (edits === undefined) return;
  const merged = structuredClone(element) as Record<string, unknown>;
  for (const edit of edits) write(merged, edit, batch, appendPointer(setPath, edit.key));
  if (batch.failed()) return;
  const candidate = merged as Element;
  if (!batch.assets.refs(candidate, setPath)) return;
  const updated = batch.finish(candidate, (inner) => mapPath(inner, edits, setPath), element.id);
  if (updated === undefined) return;
  if (edits.some((edit) => ["text", "asset", "rows", "columns"].includes(edit.segments[0]!)))
    checkElementContent(updated, batch, setPath, element);
  found.slide.elements[found.index] = updated;
}

/** The entries of `set` as edits; reports bad keys and overlapping places. */
function readEdits(
  op: UpdateElementOp,
  type: Element["type"],
  batch: Batch,
  setPath: string,
): Edit[] | undefined {
  const shape = FEATURES[type].schema.schema.shape as Record<string, unknown>;
  const edits: Edit[] = [];
  for (const [key, value] of Object.entries(op.set)) {
    const at = appendPointer(setPath, key);
    const segments = key.startsWith("/") ? parsePointer(key) : [key];
    if (segments === undefined || segments.some((s) => s === "-" || s === PROTO_KEY)) {
      batch.report("op/invalid-path", `"${key}" is not a usable JSON Pointer.`, at, { key });
      continue;
    }
    const field = segments[0]!;
    if ((IMMUTABLE_FIELDS as readonly string[]).includes(field)) {
      batch.report("op/immutable-field", `Field "${field}" cannot be changed.`, at, { field });
    } else if (!Object.hasOwn(shape, field)) {
      batch.report("op/invalid", `An element of type ${type} has no field "${field}".`, at, {
        reason: "schema/unknown-field",
        field,
      });
    } else {
      edits.push({ key, segments, value });
    }
  }
  // Two keys overlap when one place is the other or contains it: `rows`, `/rows`,
  // `/rows/0/height`. Each key is checked against the keys before it, both ways.
  const place = (segments: readonly string[]) => JSON.stringify(segments);
  const keys = new Map<string, string>();
  const inner = new Map<string, string>();
  for (const edit of edits) {
    let other = keys.get(place(edit.segments)) ?? inner.get(place(edit.segments));
    for (let n = 1; other === undefined && n < edit.segments.length; n++) {
      other = keys.get(place(edit.segments.slice(0, n)));
    }
    if (other !== undefined) {
      batch.report(
        "op/invalid-path",
        `"${edit.key}" overlaps "${other}" of the same set.`,
        appendPointer(setPath, edit.key),
        { key: edit.key, overlaps: other },
      );
      continue;
    }
    keys.set(place(edit.segments), edit.key);
    for (let n = 1; n < edit.segments.length; n++) {
      inner.set(place(edit.segments.slice(0, n)), edit.key);
    }
  }
  return batch.failed() ? undefined : edits;
}

/** Writes one edit into the element copy; reports `op/path-not-found`. */
function write(target: Record<string, unknown>, edit: Edit, batch: Batch, at: string): void {
  const notFound = () =>
    batch.report("op/path-not-found", `Nothing at "${edit.key}" in the element.`, at, {
      key: edit.key,
    });
  let parent: unknown = target;
  const last = edit.segments.length - 1;
  for (let i = 0; i < last; i++) {
    const segment = edit.segments[i]!;
    if (Array.isArray(parent) && INDEX.test(segment) && Number(segment) < parent.length) {
      parent = parent[Number(segment)];
    } else if (isRecord(parent) && Object.hasOwn(parent, segment)) {
      parent = parent[segment];
    } else {
      notFound();
      return;
    }
  }
  const segment = edit.segments[last]!;
  if (Array.isArray(parent)) {
    if (INDEX.test(segment) && Number(segment) < parent.length)
      parent[Number(segment)] = edit.value;
    else notFound();
  } else if (!isRecord(parent)) {
    notFound();
  } else if (edit.value === null) {
    delete parent[segment];
  } else {
    parent[segment] = edit.value;
  }
}

/**
 * Where a problem of the merged element is reported: inside the key whose place contains
 * it (`/0/set/~1rows~11~1height`), otherwise at its path inside the element under `set`.
 */
function mapPath(inner: string, edits: readonly Edit[], setPath: string): string {
  const segments = parsePointer(inner) ?? [];
  for (const edit of edits) {
    if (edit.segments.every((s, i) => segments[i] === s)) {
      return appendPointer(setPath, edit.key, ...segments.slice(edit.segments.length));
    }
  }
  return setPath + inner;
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
