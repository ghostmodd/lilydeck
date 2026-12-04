import { el } from "../../internal/xml/index.ts";
import {
  bodyProperties,
  fillProperties,
  lineProperties,
  objectName,
  paragraphs,
  presetGeometry,
  transform,
  type ExportContext,
  type FeatureExporter,
} from "../../export/contract.ts";
import type { Geometry, ShapeElement } from "./schema.ts";

/**
 * `a:prstGeom/@prst` by geometry (features/shape.md, "Экспорт"): the same name. Release 0.1
 * has only `rect`; stage 5 adds a row per geometry (and writes `line` as `p:cxnSp`).
 */
export const GEOMETRY_PRESETS = { rect: "rect" } as const satisfies Record<Geometry, string>;

/** Writes a shape as `p:sp`: placeholder for a role, explicit fill and outline, optional text. */
export const shapeExporter: FeatureExporter<ShapeElement> = {
  write(element: ShapeElement, context: ExportContext) {
    const { units } = context;
    const id = context.nextShapeId();
    const placeholder = element.role === undefined ? undefined : context.placeholder(element.role);
    return el("p:sp", {}, [
      el("p:nvSpPr", {}, [
        el("p:cNvPr", { id, name: objectName(element.id) }),
        el("p:cNvSpPr", {}, [placeholder !== undefined && el("a:spLocks", { noGrp: 1 })]),
        el("p:nvPr", {}, [
          placeholder !== undefined &&
            el("p:ph", {
              type: placeholder.type,
              idx: placeholder.idx === 0 ? undefined : placeholder.idx,
            }),
        ]),
      ]),
      el("p:spPr", {}, [
        transform(element, units),
        presetGeometry(GEOMETRY_PRESETS[element.geometry]),
        fillProperties(element.fill, units),
        lineProperties(element.stroke, units),
      ]),
      element.text !== undefined &&
        el("p:txBody", {}, [
          bodyProperties(element.text, units),
          el("a:lstStyle"),
          ...paragraphs(element.text.paragraphs, context),
        ]),
    ]);
  },
};
