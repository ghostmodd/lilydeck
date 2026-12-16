import { z } from "zod";
import type { ElementObjectSchema } from "../../features/contract.ts";
import { FEATURES, type NewElement } from "../../features/index.ts";
import { BackgroundSchema } from "../../schema/common.ts";
import { LIMITS } from "../../schema/limits.ts";
import { ElementIdSchema, SlideIdSchema, text } from "../../schema/primitives.ts";
import { safeRecord } from "../../schema/safe_record.ts";
import { isRecord } from "../../schema/walk.ts";
import { SlotValueSchema } from "../slots/index.ts";

/** Operations per batch (04-semantic.md, "Применение"). */
export const MAX_OPS = 1000;

/** Zero-based position; its upper bound depends on the deck and is checked by `apply`. */
const PositionSchema = z.int().min(0);
const NotesSchema = text(LIMITS.notesLength, { multiline: true });
const SlotValuesSchema = safeRecord(z.string(), SlotValueSchema);

/** Element fields fixed for the element's life. */
export const IMMUTABLE_FIELDS = ["id", "type"] as const;

type FeatureSchemas = (typeof FEATURES)[keyof typeof FEATURES]["schema"]["schema"];
const featureSchemas = Object.values(FEATURES).map((f) => f.schema.schema) as FeatureSchemas[];

/** `NewElement`: a canonical element without `id`, from the feature registry. */
export const NewElementSchema = z.discriminatedUnion(
  "type",
  featureSchemas.map((s) => (s as ElementObjectSchema).omit({ id: true })) as unknown as [
    ElementObjectSchema,
    ...ElementObjectSchema[],
  ],
) as unknown as z.ZodType<NewElement>;

/**
 * `ElementPatch`: top-level fields of any element type; a value replaces the field,
 * `null` removes an optional one. A key starting with `/` is a JSON Pointer inside the
 * element and takes any value. Whether a field belongs to the target element's type,
 * the pointers and the merged element are checked by `updateElement`. `id` and `type`
 * are accepted here so that changing them is reported as `op/immutable-field`.
 */
function patchSchema() {
  const fields = new Map<string, z.core.$ZodType[]>();
  for (const schema of featureSchemas) {
    for (const [key, field] of Object.entries((schema as ElementObjectSchema).shape)) {
      if ((IMMUTABLE_FIELDS as readonly string[]).includes(key)) continue;
      const def = field._zod.def as { type: string; innerType?: z.core.$ZodType };
      const inner = def.type === "optional" && def.innerType !== undefined ? def.innerType : field;
      const list = fields.get(key) ?? [];
      if (!list.includes(inner)) list.push(inner);
      fields.set(key, list);
    }
  }
  const shape: Record<string, z.ZodType> = {};
  for (const [key, options] of fields) {
    const value =
      options.length === 1
        ? (options[0] as z.ZodType)
        : z.union(options as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]]);
    shape[key] = value.nullable().exactOptional();
  }
  for (const key of IMMUTABLE_FIELDS) {
    shape[key] = z.unknown().describe("Cannot be changed: op/immutable-field.").exactOptional();
  }
  return (
    new ZodPointerObject({ type: "object", shape, catchall: z.unknown() }) as z.ZodObject
  ).meta({
    additionalProperties: false,
    patternProperties: {
      "^/": { description: "JSON Pointer inside the element: the value replaces one place." },
    },
  });
}

/**
 * A strict object that also admits keys starting with `/`, each with any value. Other
 * unknown keys are `unrecognized_keys` issues found in the input, as `z.strictObject`
 * finds them: a catchall alone would accept them, and would drop an own `__proto__` key
 * from the output unseen (08-security.md, "Правила JSON-входа"). Clones (`.meta`) keep
 * the check because they are built by the same constructor.
 */
const ZodPointerObject: z.core.$constructor<z.ZodObject> = z.core.$constructor(
  "ZodPointerObject",
  (inst, def) => {
    z.ZodObject.init(inst, def);
    const parse = inst._zod.parse;
    inst._zod.parse = (payload, ctx) => {
      const input = payload.value;
      if (isRecord(input)) {
        const keys = Object.keys(input).filter(
          (key) => !Object.hasOwn(def.shape, key) && !key.startsWith("/"),
        );
        if (keys.length > 0) {
          payload.issues.push({ code: "unrecognized_keys", keys, input, path: [], inst });
        }
      }
      return parse(payload, ctx);
    };
  },
);

export const ElementPatchSchema = patchSchema() as unknown as z.ZodType<Record<string, unknown>>;

export const AddSlideOpSchema = z.strictObject({
  op: z.literal("addSlide"),
  layout: z.string(),
  slots: SlotValuesSchema.exactOptional(),
  notes: NotesSchema.exactOptional(),
  at: PositionSchema.exactOptional(),
});

export const ReplaceSlideOpSchema = z.strictObject({
  op: z.literal("replaceSlide"),
  slide: SlideIdSchema,
  layout: z.string(),
  slots: SlotValuesSchema.exactOptional(),
  notes: NotesSchema.exactOptional(),
});

export const RemoveSlideOpSchema = z.strictObject({
  op: z.literal("removeSlide"),
  slide: SlideIdSchema,
});

export const MoveSlideOpSchema = z.strictObject({
  op: z.literal("moveSlide"),
  slide: SlideIdSchema,
  to: PositionSchema,
});

export const SetSlotOpSchema = z.strictObject({
  op: z.literal("setSlot"),
  slide: SlideIdSchema,
  slot: z.string(),
  value: SlotValueSchema.nullable(),
});

export const UpdateSlideOpSchema = z.strictObject({
  op: z.literal("updateSlide"),
  slide: SlideIdSchema,
  set: z.strictObject({
    background: BackgroundSchema.exactOptional(),
    notes: NotesSchema.nullable().exactOptional(),
  }),
});

export const AddElementOpSchema = z.strictObject({
  op: z.literal("addElement"),
  slide: SlideIdSchema,
  element: NewElementSchema,
  at: PositionSchema.exactOptional(),
});

export const UpdateElementOpSchema = z.strictObject({
  op: z.literal("updateElement"),
  element: ElementIdSchema,
  set: ElementPatchSchema,
});

export const RemoveElementOpSchema = z.strictObject({
  op: z.literal("removeElement"),
  element: ElementIdSchema,
});

/** One operation (04-semantic.md, "Операции"). */
export const OpSchema = z.discriminatedUnion("op", [
  AddSlideOpSchema,
  ReplaceSlideOpSchema,
  RemoveSlideOpSchema,
  MoveSlideOpSchema,
  SetSlotOpSchema,
  UpdateSlideOpSchema,
  AddElementOpSchema,
  UpdateElementOpSchema,
  RemoveElementOpSchema,
]);

/** A batch: what `apply` takes and what `ops-<version>.json` describes. */
export const OpBatchSchema = z.array(OpSchema).max(MAX_OPS);

export type Op = z.infer<typeof OpSchema>;
export type OpName = Op["op"];
export type OpOf<N extends OpName> = Extract<Op, { op: N }>;
export type AddSlideOp = OpOf<"addSlide">;
export type ReplaceSlideOp = OpOf<"replaceSlide">;
export type RemoveSlideOp = OpOf<"removeSlide">;
export type MoveSlideOp = OpOf<"moveSlide">;
export type SetSlotOp = OpOf<"setSlot">;
export type UpdateSlideOp = OpOf<"updateSlide">;
export type AddElementOp = OpOf<"addElement">;
export type UpdateElementOp = OpOf<"updateElement">;
export type RemoveElementOp = OpOf<"removeElement">;
export type ElementPatch = Record<string, unknown>;
