/**
 * Slot kind contract (03-template.md "Слоты", 04-semantic.md "Значения слотов").
 * A slot kind is a folder-free unit registered in `slots/index.ts` → `SLOT_KINDS`: the
 * template schema of the slot, the schema of its value, template checks, and how to
 * build and update the element. `apply`, `validateTemplate` and the JSON Schemas pick a
 * new kind up from the registry; table and chart kinds (stages 6–7) add one line there.
 */
import type { z } from "zod";
import type { Diagnostic } from "../../diagnostics/types.ts";
import type { AssetMeta } from "../../schema/asset.ts";
import type { Element, NewElement } from "../../features/index.ts";
import type { DiagnosticCode } from "../../diagnostics/codes.ts";
import type { TextBody } from "../../schema/text.ts";

/** Template schema of one slot kind: a strict object whose `kind` is a string literal. */
export type SlotObjectSchema = z.ZodObject<
  { kind: z.ZodLiteral<string> } & z.core.$ZodShape,
  z.core.$strict
>;

/** Theme reference resolver of a validated template. */
export interface ThemeResolver {
  /** `"$name"` → theme color, `"#RRGGBB"` unchanged. */
  color(ref: string): string;
  /** `"$heading"` / `"$body"` → theme font, a font name unchanged. */
  font(ref: string): string;
}

/** What `SlotKind.check` gets: the JSON Pointer of the slot in the template. */
export interface TemplateCheckContext {
  readonly path: string;
}

/** Services of `apply` available to a slot kind while it builds an element. */
export interface SlotContext {
  /** JSON Pointer of the value in the batch, e.g. `/2/slots/body` or `/0/value`. */
  readonly path: string;
  /** Resolver of the template, when one is in use. */
  readonly theme: ThemeResolver | undefined;
  report(code: DiagnosticCode, message: string, data?: Record<string, unknown>): void;
  /** Metadata from the manifest or `ApplyContext.assets`; reports `op/unknown-asset`. */
  asset(id: string, path: string): AssetMeta | undefined;
  /**
   * Estimates the text of a shape and applies the fitting rule (04 "Правило подгонки"):
   * with `fit`, all runs may shrink down to `fit.minSize`. Reports `text/shrunk`,
   * `text/overflow`, `text/unknown-font-metrics`; returns the possibly shrunk body.
   */
  fitText(body: TextBody, box: { w: number; h: number }, fit?: { minSize: number }): TextBody;
}

/** Why a template slot could not be found for `setSlot`. */
export type SlotLookupFailure = "template" | "layout" | "slot";

export interface SlotKind<S extends SlotObjectSchema = SlotObjectSchema, V = unknown> {
  /** Discriminator, equal to the `kind` literal of `schema`. */
  readonly kind: z.infer<S>["kind"];
  readonly schema: S;
  /** Schema of the slot value in operations (also what outline projects). */
  readonly value: z.ZodType<V>;
  /** `setSlot` on an existing element needs the template slot (images: the slot frame). */
  readonly updateNeedsTemplate: boolean;
  /** Template rules structure cannot express; `schema/template-invalid` with paths under `ctx.path`. */
  check(slot: z.infer<S>, ctx: TemplateCheckContext): Diagnostic[];
  /** Builds the element of a filled slot; `undefined` after reporting an error. */
  create(
    slot: z.infer<S>,
    value: V,
    ctx: SlotContext & { theme: ThemeResolver },
  ): NewElement | undefined;
  /** Whether an existing element can hold a value of this kind. */
  accepts(element: Element): boolean;
  /**
   * `setSlot` on an existing element (04 "Правила setSlot"). `slot` is the template slot
   * when the template has it; never `undefined` if `updateNeedsTemplate`.
   */
  update(
    element: Element,
    value: V,
    slot: z.infer<S> | undefined,
    ctx: SlotContext,
  ): Element | undefined;
}

/** Limits of templates (03-template.md, "Правила валидации"; decision R12). */
export const TEMPLATE_LIMITS = {
  layouts: 100,
  slotsPerLayout: 50,
  decorPerLayout: 200,
  themeColors: 64,
  descriptionLength: 1000,
} as const satisfies Record<string, number>;
