import { appendPointer } from "../../diagnostics/pointer.ts";
import type { Element } from "../../features/index.ts";
import type { Slide } from "../../schema/deck.ts";
import type { Batch } from "../batch.ts";
import type { SlotLookupFailure, ThemeResolver } from "../slots/contract.ts";
import { kindOfValue, type Slot } from "../slots/index.ts";
import { createSlotElement } from "./build_slide.ts";
import type { SetSlotOp } from "./schema.ts";

type Lookup =
  { slot: Slot; theme: ThemeResolver } | { failure: SlotLookupFailure; message: string };

/** The template slot of a slide (04 "Правила setSlot"): via the slide's `layout` label. */
function templateSlot(batch: Batch, slide: Slide, name: string): Lookup {
  const { template, theme } = batch.options;
  if (template === undefined || theme === undefined) {
    return { failure: "template", message: "This change needs context.template." };
  }
  const layout = template.layouts.find((l) => l.name === slide.layout);
  if (slide.layout === undefined || layout === undefined) {
    return {
      failure: "layout",
      message: `Slide layout "${slide.layout ?? ""}" is not in template "${template.name}".`,
    };
  }
  const slot = layout.slots.find((s) => s.name === name);
  if (slot === undefined) {
    return { failure: "slot", message: `Layout "${layout.name}" has no slot "${name}".` };
  }
  return { slot, theme };
}

const FAILURE_CODE = {
  template: "op/template-required",
  layout: "op/unknown-layout",
  slot: "op/unknown-slot",
} as const;

/** Elements of a recreated slot go below the first element of a later slot of the layout. */
function insertionIndex(slide: Slide, slot: string, batch: Batch): number {
  const layout = batch.options.template?.layouts.find((l) => l.name === slide.layout);
  const order = layout?.slots.map((s) => s.name) ?? [];
  const after = order.slice(order.indexOf(slot) + 1);
  const index = slide.elements.findIndex((e) => e.slot !== undefined && after.includes(e.slot));
  return index < 0 ? slide.elements.length : index;
}

/**
 * Changes the content of one slot (04-semantic.md, "Правила setSlot"). The slot element
 * keeps its id; a missing element is recreated from the template slot.
 */
export function setSlot(op: SetSlotOp, batch: Batch, index: number, path: string): void {
  const found = batch.slide(op.slide, appendPointer(path, "slide"));
  if (found === undefined) return;
  const slide = found.slide;
  const valuePath = appendPointer(path, "value");
  const elementIndex = slide.elements.findIndex((e) => e.slot === op.slot);
  const element = slide.elements[elementIndex];
  const lookup = templateSlot(batch, slide, op.slot);
  const slotFound = "slot" in lookup ? lookup : undefined;
  if (slotFound !== undefined && batch.useTemplate(path) === undefined) return;

  if (op.value === null) {
    if (slotFound?.slot.required === true) {
      batch.report("op/required-slot-missing", `Slot "${op.slot}" is required.`, valuePath, {
        slot: op.slot,
      });
      return;
    }
    if (element === undefined && slotFound === undefined) {
      batch.report(
        "op/slot-not-found",
        `The slide has no element of slot "${op.slot}".`,
        appendPointer(path, "slot"),
        {
          slot: op.slot,
        },
      );
      return;
    }
    if (element !== undefined) slide.elements.splice(elementIndex, 1);
    return;
  }

  if (element === undefined) {
    if (slotFound === undefined) {
      batch.report(
        "op/slot-not-found",
        `The slide has no element of slot "${op.slot}".`,
        appendPointer(path, "slot"),
        {
          slot: op.slot,
        },
      );
      return;
    }
    const created = createSlotElement(batch, slotFound.slot, op.value, slotFound.theme, valuePath);
    if (created === undefined) return;
    slide.elements.splice(insertionIndex(slide, op.slot, batch), 0, created);
    batch.record(index, { elements: [created.id] });
    return;
  }

  const kind = kindOfValue(op.value);
  const expected = slotFound?.slot.kind;
  if (
    kind === undefined ||
    (expected !== undefined && kind.kind !== expected) ||
    !kind.accepts(element)
  ) {
    batch.report("op/slot-value-type", `The value does not fit slot "${op.slot}".`, valuePath, {
      slot: op.slot,
      ...(expected === undefined ? {} : { kind: expected }),
    });
    return;
  }
  if (kind.updateNeedsTemplate && slotFound === undefined) {
    const failure = lookup as Extract<Lookup, { failure: SlotLookupFailure }>;
    batch.report(FAILURE_CODE[failure.failure], failure.message, path, { slot: op.slot });
    return;
  }
  const ctx = batch.slotContext(valuePath, slotFound?.theme);
  const updated: Element | undefined = kind.update(element, op.value, slotFound?.slot, ctx);
  if (updated === undefined) return;
  const finished = batch.finish(updated, () => valuePath, element.id);
  if (finished !== undefined) slide.elements[elementIndex] = finished;
}
