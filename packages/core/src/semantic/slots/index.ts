/**
 * Registry of slot kinds (03-template.md, "Схема"). Release 0.1 has `text` and `image`
 * (roadmap.md, "Состав выпуска 0.1"). To add a kind (table, chart): write
 * `slots/<kind>.ts` implementing `SlotKind` and add ONE line to `SLOT_KINDS`; the template
 * schema, the operation schemas, `apply` and the JSON Schemas pick it up.
 */
import { z } from "zod";
import type { Diagnostic } from "../../diagnostics/types.ts";
import type { SlotKind, SlotObjectSchema, TemplateCheckContext } from "./contract.ts";
import { imageSlot } from "./image.ts";
import { textSlot } from "./text.ts";

export const SLOT_KINDS = {
  text: textSlot,
  image: imageSlot,
} as const;

type Kinds = typeof SLOT_KINDS;
export type SlotKindName = keyof Kinds;
type SlotSchemas = Kinds[SlotKindName]["schema"];
type ValueSchemas = Kinds[SlotKindName]["value"];

/** A template slot of any registered kind. */
export const SlotSchema = z.discriminatedUnion(
  "kind",
  Object.values(SLOT_KINDS).map((k) => k.schema) as [SlotSchemas, ...SlotSchemas[]],
);
export type Slot = z.infer<typeof SlotSchema>;

/** A slot value of any registered kind (04-semantic.md, "Значения слотов"). */
export const SlotValueSchema = z.union(
  Object.values(SLOT_KINDS).map((k) => k.value) as [ValueSchemas, ...ValueSchemas[]],
);
export type SlotValue = z.infer<typeof SlotValueSchema>;

/** The registered kind of a template slot, untyped for generic callers. */
export function slotKind(slot: Slot): SlotKind<SlotObjectSchema, unknown> {
  return SLOT_KINDS[slot.kind] as unknown as SlotKind<SlotObjectSchema, unknown>;
}

/** The kind whose value schema accepts `value`; kinds have disjoint values. */
export function kindOfValue(value: unknown): SlotKind<SlotObjectSchema, unknown> | undefined {
  const kinds = Object.values(SLOT_KINDS) as unknown as SlotKind<SlotObjectSchema, unknown>[];
  return kinds.find((kind) => kind.value.safeParse(value).success);
}

/** Template checks of one slot by its kind. */
export function checkSlot(slot: Slot, ctx: TemplateCheckContext): Diagnostic[] {
  return slotKind(slot).check(slot, ctx);
}
