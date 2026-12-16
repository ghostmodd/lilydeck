import type { ElementOfType, ElementType } from "../features/index.ts";
import { chartExporter } from "../features/chart/export.ts";
import { imageExporter } from "../features/image/export.ts";
import { shapeExporter } from "../features/shape/export.ts";
import { tableExporter } from "../features/table/export.ts";
import type { FeatureExporter } from "./contract.ts";

export type ExporterRegistry = {
  readonly [T in ElementType]: FeatureExporter<ElementOfType<T>>;
};

/**
 * Exporters of `lilydeck/export` by element type. This registry imports only
 * `features/<type>/export.ts`.
 *
 * How to register a feature: `import { <type>Exporter } from "../features/<type>/export.ts";`
 * and add `<type>: <type>Exporter,` below. The mapping is total: a type without an
 * exporter does not compile.
 */
export const EXPORTERS: ExporterRegistry = {
  shape: shapeExporter,
  image: imageExporter,
  table: tableExporter,
  chart: chartExporter,
};
