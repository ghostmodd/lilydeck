/**
 * `shape` importer (features/shape.md, "Импорт"; release 0.1: only `rect`). Other
 * geometries with text become `rect` with `import/geometry-degraded`; without text, and
 * all lines, they are dropped (decisions.md S13, roadmap.md stage 2).
 */
import { child, is, type XmlNode } from "../../internal/xml/index.ts";
import {
  NS,
  geometryOf,
  hasText,
  placeholderOf,
  placeholderType,
  readShapeFill,
  readStroke,
  readTextBody,
  reportEffects,
  type FeatureImporter,
  type ImportContext,
} from "../../import/contract.ts";
import type { ShapeElement } from "./schema.ts";

type NewShape = Omit<ShapeElement, "id">;

const FIELD_PLACEHOLDERS = new Set(["dt", "ftr", "sldNum"]);

export const shapeImporter: FeatureImporter = {
  matches(node) {
    return is(node, NS.p, "sp") || is(node, NS.p, "cxnSp");
  },

  async read(node, context) {
    const report = (
      code: Parameters<ImportContext["diagnostics"]["add"]>[0],
      message: string,
      data?: Record<string, unknown>,
    ) => context.diagnostics.add(code, message, data === undefined ? {} : { data });
    if (is(node, NS.p, "cxnSp")) {
      report("import/element-dropped", "Lines are not supported in this release.", {
        kind: "line",
      });
      return [];
    }
    const ph = placeholderOf(node);
    const phType = ph === undefined ? undefined : placeholderType(ph);
    if (phType !== undefined && FIELD_PLACEHOLDERS.has(phType)) {
      report("import/field-dropped", "Date, footer and slide number placeholders are dropped.", {
        placeholder: phType,
      });
      return [];
    }
    const chain = context.placeholderChain(node);
    const spPrs = chain.map((n) => child(n, NS.p, "spPr"));
    const style = chain.map((n) => child(n, NS.p, "style")).find((s) => s !== undefined);
    const textPresent = hasText(node);

    const geometry = geometryOf(
      spPrs.find(
        (s) =>
          s !== undefined &&
          (child(s, NS.a, "prstGeom") ?? child(s, NS.a, "custGeom")) !== undefined,
      ),
    );
    if (geometry.preset !== "rect") {
      if (!textPresent) {
        report("import/element-dropped", "Geometry is not supported in this release.", {
          kind: "geometry",
          geometry: geometry.preset ?? "custom",
        });
        return [];
      }
      report("import/geometry-degraded", "Geometry replaced by a rectangle.", {
        geometry: geometry.preset ?? "custom",
      });
    } else if (geometry.adjusted) {
      context.diagnostics.add("import/geometry-degraded", "Shape adjustments ignored.", {
        severity: "info",
      });
    }

    const fill = readShapeFill(spPrs, style, context);
    const stroke = readStroke(spPrs, style, context);
    reportEffects(spPrs, style, context);

    // An untouched prompt placeholder: no characters, no fill, no stroke, no own position.
    // A placeholder with its own `a:xfrm` is kept even when empty: export writes a role
    // shape whose runs are all empty exactly like that (G2; decisions.md I4).
    if (
      ph !== undefined &&
      !textPresent &&
      fill === undefined &&
      stroke === undefined &&
      !ownPosition(node)
    ) {
      return [];
    }
    const box = context.box(node);
    if (box === undefined || box.w <= 0 || box.h <= 0) {
      report("import/element-dropped", "Shape has no usable rectangle.", {
        kind: "shape",
        reason: "geometry",
      });
      return [];
    }
    // `text` exists whenever the shape has a text body: a paragraph of empty runs is
    // written as an empty `a:p` (decisions.md I4) and must come back.
    const text = await readTextBody(node, chain, style, context);

    const shape: NewShape = {
      type: "shape",
      geometry: "rect",
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
    };
    if (box.rotation !== 0) shape.rotation = box.rotation;
    if (box.flipH) shape.flipH = true;
    if (box.flipV) shape.flipV = true;
    if (fill !== undefined) shape.fill = fill;
    if (stroke !== undefined) shape.stroke = stroke;
    if (text !== undefined) {
      shape.text = text;
      const role = roleOf(phType);
      if (role === "title") shape.role = context.claim("title") ? "title" : "body";
      else if (role !== undefined) shape.role = role;
    }
    return [shape];
  },
};

function ownPosition(node: XmlNode): boolean {
  const spPr = child(node, NS.p, "spPr");
  return spPr !== undefined && child(spPr, NS.a, "xfrm") !== undefined;
}

function roleOf(type: string | undefined): ShapeElement["role"] {
  if (type === "title" || type === "ctrTitle") return "title";
  if (type === "body" || type === "subTitle" || type === "obj") return "body";
  return undefined;
}
