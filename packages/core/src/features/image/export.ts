import { el } from "../../internal/xml/index.ts";
import {
  hyperlinkClick,
  objectName,
  presetGeometry,
  transform,
  type ExportContext,
  type FeatureExporter,
} from "../../export/contract.ts";
import type { ImageElement } from "./schema.ts";

/** `a:prstGeom/@prst` by mask (features/image.md, "Экспорт"); no mask is a rectangle. */
const MASK_PRESETS = { rect: "rect", ellipse: "ellipse" } as const;

/** Writes an image as `p:pic` with a stretched blip from the asset's media part. */
export const imageExporter: FeatureExporter<ImageElement> = {
  write(element: ImageElement, context: ExportContext) {
    const { units } = context;
    const opacity = element.opacity ?? 1;
    const crop = element.crop;
    return el("p:pic", {}, [
      el("p:nvPicPr", {}, [
        el(
          "p:cNvPr",
          { id: context.nextShapeId(), name: objectName(element.id), descr: element.alt },
          [element.link !== undefined && hyperlinkClick(element.link, context)],
        ),
        el("p:cNvPicPr", {}, [el("a:picLocks", { noChangeAspect: 1 })]),
        el("p:nvPr"),
      ]),
      el("p:blipFill", {}, [
        el("a:blip", { "r:embed": context.media(element.asset) }, [
          opacity < 1 && el("a:alphaModFix", { amt: units.fractionToPercentage(opacity) }),
        ]),
        el(
          "a:srcRect",
          crop === undefined
            ? {}
            : {
                l: units.fractionToPercentage(crop.l),
                t: units.fractionToPercentage(crop.t),
                r: units.fractionToPercentage(crop.r),
                b: units.fractionToPercentage(crop.b),
              },
        ),
        el("a:stretch", {}, [el("a:fillRect")]),
      ]),
      el("p:spPr", {}, [
        transform(element, units),
        presetGeometry(MASK_PRESETS[element.mask ?? "rect"]),
      ]),
    ]);
  },
};
