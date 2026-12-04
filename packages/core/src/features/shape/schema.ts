import { z } from "zod";
import { diagnostic } from "../../diagnostics/result.ts";
import { appendPointer } from "../../diagnostics/pointer.ts";
import type { Diagnostic } from "../../diagnostics/types.ts";
import { FillSchema, StrokeSchema, elementBaseShape, transformShape } from "../../schema/common.ts";
import { TextBodySchema } from "../../schema/text.ts";
import type { CheckContext, FeatureSchema } from "../contract.ts";

/**
 * Geometries of release 0.1 (roadmap.md, "Состав выпуска 0.1"): only `rect`.
 * Extension point, stage 5: append "roundRect", "ellipse", "triangle", "diamond",
 * "rightArrow", "line" here once every part of the contract handles them, and give
 * `line` its own rules in `check` below.
 */
export const SHAPE_GEOMETRIES = ["rect"] as const;

export const ShapeElementSchema = z.strictObject({
  type: z.literal("shape"),
  ...elementBaseShape,
  ...transformShape,
  geometry: z.enum(SHAPE_GEOMETRIES),
  fill: FillSchema.exactOptional(),
  stroke: StrokeSchema.exactOptional(),
  text: TextBodySchema.exactOptional(),
  role: z.enum(["title", "body"]).exactOptional(),
});

export type ShapeElement = z.infer<typeof ShapeElementSchema>;
export type Geometry = ShapeElement["geometry"];

function check(element: ShapeElement, context: CheckContext): Diagnostic[] {
  const found: Diagnostic[] = [];
  // Every geometry of 0.1 needs a non-empty rectangle; zero sizes are only for `line`.
  for (const side of ["w", "h"] as const) {
    if (element[side] <= 0) {
      found.push(
        diagnostic("schema/geometry-constraint", `Shape ${side} must be greater than 0.`, {
          path: appendPointer(context.path, side),
        }),
      );
    }
  }
  if (element.role !== undefined && element.text === undefined) {
    found.push(
      diagnostic("schema/role-constraint", "A role requires text.", {
        path: appendPointer(context.path, "role"),
      }),
    );
  }
  if (element.role === "title") {
    const earlier = context.slide.elements
      .slice(0, context.elementIndex)
      .some((other) => other.type === "shape" && other.role === "title");
    if (earlier) {
      found.push(
        diagnostic("schema/role-constraint", "A slide has at most one title.", {
          path: appendPointer(context.path, "role"),
        }),
      );
    }
  }
  return found;
}

export const shapeFeature = {
  type: "shape",
  schema: ShapeElementSchema,
  check,
} satisfies FeatureSchema<typeof ShapeElementSchema>;
