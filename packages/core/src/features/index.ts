/**
 * Registry of the root entry point (09-extensibility.md, "Реестры"): `schema.ts` and
 * `outline.ts` of every feature. Other entry points keep their own registries
 * (`import/registry.ts`, `export/registry.ts`, `render/registry.ts`).
 *
 * How to add a feature: create `features/<type>/` with all parts and add ONE line to
 * `FEATURES` below; `ElementSchema`, `Element`, `OutlineElement` and `validate` pick it up.
 */
import { z } from "zod";
import type { Diagnostic } from "../diagnostics/types.ts";
import { chartOutliner } from "./chart/outline.ts";
import { chartFeature } from "./chart/schema.ts";
import type { CheckContext, ElementText, FeatureOutliner, OutlineElementBase } from "./contract.ts";
import { imageOutliner } from "./image/outline.ts";
import { imageFeature } from "./image/schema.ts";
import { shapeOutliner } from "./shape/outline.ts";
import { shapeFeature } from "./shape/schema.ts";
import { tableOutliner } from "./table/outline.ts";
import { tableFeature } from "./table/schema.ts";

export const FEATURES = {
  shape: { schema: shapeFeature, outline: shapeOutliner },
  image: { schema: imageFeature, outline: imageOutliner },
  table: { schema: tableFeature, outline: tableOutliner },
  chart: { schema: chartFeature, outline: chartOutliner },
} as const;

type Features = typeof FEATURES;
export type ElementType = keyof Features;
type ElementSchemas = Features[ElementType]["schema"]["schema"];

/** Discriminated union of every registered element type, in registry order. */
export const ElementSchema = z.discriminatedUnion(
  "type",
  Object.values(FEATURES).map((f) => f.schema.schema) as [ElementSchemas, ...ElementSchemas[]],
);

export type Element = z.infer<typeof ElementSchema>;
export type ElementOfType<T extends ElementType> = Extract<Element, { type: T }>;
/** An element without `id`: what importers and operations produce before ids are assigned. */
export type NewElement = Element extends infer E
  ? E extends Element
    ? Omit<E, "id">
    : never
  : never;
export type OutlineElement = ReturnType<Features[ElementType]["outline"]["outline"]>;

export const ELEMENT_TYPES = Object.keys(FEATURES) as ElementType[];

export function isElementType(value: unknown): value is ElementType {
  return typeof value === "string" && Object.hasOwn(FEATURES, value);
}

/** Runs the feature's `check` for one element. */
export function checkElement(element: Element, context: CheckContext): Diagnostic[] {
  const feature = FEATURES[element.type].schema as {
    check(element: Element, context: CheckContext): Diagnostic[];
  };
  return feature.check(element, context);
}

/** Projects one element through its feature's outliner. */
export function outlineElement(element: Element): OutlineElement {
  const outliner = FEATURES[element.type].outline as FeatureOutliner<Element, OutlineElementBase>;
  return outliner.outline(element) as OutlineElement;
}

/** Lists the text places of one element through its feature's outliner. */
export function elementTexts(element: Element): ElementText[] {
  const outliner = FEATURES[element.type].outline as FeatureOutliner<Element, OutlineElementBase>;
  return outliner.texts(element);
}
