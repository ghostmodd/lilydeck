import type { ImageValue } from "../../schema/values.ts";
import type { FeatureOutliner } from "../contract.ts";
import type { ImageElement } from "./schema.ts";

export interface ImageOutline {
  readonly id: string;
  readonly type: "image";
  readonly image: ImageValue;
}

export const imageOutliner: FeatureOutliner<ImageElement, ImageOutline> = {
  outline(element) {
    return {
      id: element.id,
      type: "image",
      image: {
        asset: element.asset,
        ...(element.alt === undefined ? {} : { alt: element.alt }),
      },
    };
  },
  texts(element) {
    return element.alt === undefined ? [] : [{ path: "/alt", text: element.alt }];
  },
};
