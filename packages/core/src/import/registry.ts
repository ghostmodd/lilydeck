import { chartImporter } from "../features/chart/import.ts";
import { imageImporter } from "../features/image/import.ts";
import { shapeImporter } from "../features/shape/import.ts";
import { tableImporter } from "../features/table/import.ts";
import type { FeatureImporter } from "./contract.ts";

/**
 * Importers of `lilydeck/import`, tried in order for every shape tree node; the first
 * match wins. This registry imports only `features/<type>/import.ts`.
 *
 * How to register a feature: add `import { <type>Importer } from "../features/<type>/import.ts";`
 * and one entry to the array. Order matters where two importers accept the same node:
 * a picture-filled `p:sp` without text belongs to image before shape. Nodes no importer
 * matches (SmartArt, OLE frames, graphic frames with other content) are dropped with
 * `import/element-dropped` by the entry point.
 */
export const IMPORTERS: readonly FeatureImporter[] = [
  imageImporter,
  shapeImporter,
  chartImporter,
  tableImporter,
];
