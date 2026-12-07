import type { ElementOfType, ElementType } from "../features/index.ts";
import { chartRenderer } from "../features/chart/render.ts";
import { imageRenderer } from "../features/image/render.ts";
import { shapeRenderer } from "../features/shape/render.ts";
import { tableRenderer } from "../features/table/render.ts";
import type { FeatureRenderer } from "./contract.ts";

export type RendererRegistry = {
  readonly [T in ElementType]: FeatureRenderer<ElementOfType<T>>;
};

/**
 * Renderers of `lilideck/render` by element type. This registry imports only
 * `features/<type>/render.ts`.
 *
 * How to register a feature: `import { <type>Renderer } from "../features/<type>/render.ts";`
 * and add `<type>: <type>Renderer,` below. The mapping is total over `ElementType`, so a
 * feature without a renderer does not compile.
 */
export const RENDERERS: RendererRegistry = {
  shape: shapeRenderer,
  image: imageRenderer,
  table: tableRenderer,
  chart: chartRenderer,
};
