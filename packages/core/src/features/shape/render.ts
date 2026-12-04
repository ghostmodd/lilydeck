import {
  finite,
  opacity,
  record,
  type FeatureRenderer,
  type Html,
  type Rect,
  type RenderContext,
} from "../../render/contract.ts";
import type { Geometry, ShapeElement } from "./schema.ts";

/** One row of the geometry table (features/shape.md, "Геометрия"). */
export interface GeometryRow {
  /** SVG path of the outline inscribed in `w × h`, in points; `n` formats numbers. */
  outline(w: number, h: number, n: (value: number) => string): string;
  /** Text area within the element box. */
  textArea(w: number, h: number): Rect;
}

/**
 * The geometry table. Total over `Geometry`: when stage 5 extends `SHAPE_GEOMETRIES`, the
 * compiler asks for the new rows here.
 */
export const SHAPE_GEOMETRY: { readonly [G in Geometry]: GeometryRow } = {
  rect: {
    outline: (w, h, n) => `M0 0H${n(w)}V${n(h)}H0Z`,
    textArea: (w, h) => ({ x: 0, y: 0, w, h }),
  },
};

type Loose = Readonly<Record<string, unknown>>;

function geometryRow(geometry: unknown): GeometryRow {
  return typeof geometry === "string" && Object.hasOwn(SHAPE_GEOMETRY, geometry)
    ? SHAPE_GEOMETRY[geometry as Geometry]
    : SHAPE_GEOMETRY.rect;
}

function outline(shape: Loose, w: number, h: number, context: RenderContext): Html {
  const fill = record(shape.fill);
  const stroke = record(shape.stroke);
  const fillOpacity = fill === undefined ? 1 : opacity(fill.opacity);
  const strokeOpacity = stroke === undefined ? 1 : opacity(stroke.opacity);
  return context.element(
    "svg",
    {
      viewBox: `0 0 ${context.number(w)} ${context.number(h)}`,
      preserveAspectRatio: "none",
      style: {
        position: "absolute",
        left: "0",
        top: "0",
        width: "100%",
        height: "100%",
        overflow: "visible",
      },
    },
    [
      context.element("path", {
        d: geometryRow(shape.geometry).outline(w, h, context.number),
        fill: fill === undefined ? "none" : context.color(fill.color),
        "fill-opacity": fillOpacity < 1 ? fillOpacity : undefined,
        stroke: stroke === undefined ? "none" : context.color(stroke.color),
        "stroke-width": stroke === undefined ? undefined : finite(stroke.width),
        "stroke-opacity": strokeOpacity < 1 ? strokeOpacity : undefined,
      }),
    ],
  );
}

/** features/shape.md, "Рендер". */
export const shapeRenderer: FeatureRenderer<ShapeElement> = {
  render(element, context) {
    const shape = element as unknown as Loose;
    const w = finite(shape.w);
    const h = finite(shape.h);
    const flipH = shape.flipH === true;
    const flipV = shape.flipV === true;
    // Text is never mirrored: the block gets the inverse of the element flip.
    const counterFlip =
      flipH || flipV ? { transform: `scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})` } : {};
    return context.box(element, {}, [
      outline(shape, w, h, context),
      shape.text !== undefined &&
        context.textBlock(shape.text, geometryRow(shape.geometry).textArea(w, h), counterFlip),
    ]);
  },
};
