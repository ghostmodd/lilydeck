import { appendPointer } from "../../diagnostics/pointer.ts";
import type { Element } from "../../features/index.ts";
import type { Background } from "../../schema/common.ts";
import type { Batch } from "../batch.ts";
import type { ThemeResolver } from "../slots/contract.ts";
import { slotKind, type Slot } from "../slots/index.ts";
import { resolveBackground, resolveDecor } from "../template/resolve.ts";
import type { Layout, Template } from "../template/schema.ts";

/** Background, decor and slot elements of a slide made from a layout. */
export interface SlideContent {
  layout: string;
  background: Background;
  elements: Element[];
}

/** The layout of `name`; reports `op/unknown-layout` at `path`. */
export function findLayout(
  batch: Batch,
  template: Template,
  name: string,
  path: string,
): Layout | undefined {
  const layout = template.layouts.find((l) => l.name === name);
  if (layout === undefined) {
    batch.report(
      "op/unknown-layout",
      `Template "${template.name}" has no layout "${name}".`,
      path,
      {
        layout: name,
        layouts: template.layouts.map((l) => l.name),
      },
    );
  }
  return layout;
}

/** Builds the element of one filled slot (also used by `setSlot` when the element is gone). */
export function createSlotElement(
  batch: Batch,
  slot: Slot,
  value: unknown,
  theme: ThemeResolver,
  path: string,
): Element | undefined {
  const kind = slotKind(slot);
  if (!kind.value.safeParse(value).success) {
    batch.report("op/slot-value-type", `Slot "${slot.name}" takes a ${slot.kind} value.`, path, {
      slot: slot.name,
      kind: slot.kind,
    });
    return undefined;
  }
  const built = kind.create(slot, value, { ...batch.slotContext(path, theme), theme });
  return built === undefined ? undefined : batch.finish(built, () => path);
}

/**
 * Creates slide content from a layout (04-semantic.md, "Создание слайда по макету"):
 * resolved background, decor first (without `slot`), then slots in array order. Values
 * live at `<opPath>/slots/<name>`.
 */
export function buildSlide(
  batch: Batch,
  template: Template,
  theme: ThemeResolver,
  layoutName: string,
  values: Readonly<Record<string, unknown>>,
  opPath: string,
): SlideContent | undefined {
  const layout = findLayout(batch, template, layoutName, appendPointer(opPath, "layout"));
  if (layout === undefined) return undefined;
  const slotsPath = appendPointer(opPath, "slots");
  for (const name of Object.keys(values)) {
    if (!layout.slots.some((s) => s.name === name)) {
      batch.report(
        "op/unknown-slot",
        `Layout "${layout.name}" has no slot "${name}".`,
        appendPointer(slotsPath, name),
        {
          slot: name,
          slots: layout.slots.map((s) => s.name),
        },
      );
    }
  }
  if (batch.failed()) return undefined;

  const background = resolveBackground(layout, theme);
  if ("image" in background) batch.assets.meta(background.image, appendPointer(opPath, "layout"));
  const elements: Element[] = [];
  for (const decor of layout.decor) {
    const element = resolveDecor(decor, theme);
    if (!batch.assets.refs(element, appendPointer(opPath, "layout"))) continue;
    const finished = batch.finish(element, () => appendPointer(opPath, "layout"));
    if (finished !== undefined) elements.push(finished);
  }
  for (const slot of layout.slots) {
    const path = appendPointer(slotsPath, slot.name);
    if (!Object.hasOwn(values, slot.name)) {
      if (slot.required === true) {
        batch.report("op/required-slot-missing", `Slot "${slot.name}" is required.`, path, {
          slot: slot.name,
        });
      } else {
        batch.report("op/slot-unfilled", `Optional slot "${slot.name}" is left empty.`, path, {
          slot: slot.name,
        });
      }
      continue;
    }
    const element = createSlotElement(batch, slot, values[slot.name], theme, path);
    if (element !== undefined) elements.push(element);
  }
  return batch.failed() ? undefined : { layout: layout.name, background, elements };
}
