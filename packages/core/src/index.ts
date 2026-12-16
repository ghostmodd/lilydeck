/**
 * Entry point `lilydeck` (13-repo.md): types and schemas, `validate`, `normalize`,
 * `createDeck`, `createMemoryAssetStore`, the asset gate `admitAsset` with
 * `compareAssetRef` for host stores (02-assets.md), `outline` and `texts` (04-semantic.md),
 * diagnostics.
 */
export { validate } from "./validate.ts";
export { normalize } from "./normalize.ts";
export { createDeck } from "./create_deck.ts";
export type { CreateDeckOptions } from "./create_deck.ts";
export { outline } from "./outline.ts";
export type { Outline, OutlineSlide, OutlineSlotValue } from "./outline.ts";
export { texts } from "./texts.ts";
export type { DeckText } from "./texts.ts";

export * from "./schema/index.ts";
export { ElementSchema, ELEMENT_TYPES } from "./features/index.ts";
export type { Element, ElementOfType, ElementType, OutlineElement } from "./features/index.ts";
export { ShapeElementSchema, SHAPE_GEOMETRIES } from "./features/shape/schema.ts";
export type { Geometry, ShapeElement } from "./features/shape/schema.ts";
export { ImageElementSchema } from "./features/image/schema.ts";
export type { ImageElement } from "./features/image/schema.ts";
export type { ShapeOutline } from "./features/shape/outline.ts";
export type { ImageOutline } from "./features/image/outline.ts";
export {
  TABLE_LIMITS,
  TableBorderSchema,
  TableCellSchema,
  TableElementSchema,
  TableRowSchema,
} from "./features/table/schema.ts";
export type { TableBorder, TableCell, TableElement, TableRow } from "./features/table/schema.ts";
export type { TableOutline, TableValue } from "./features/table/outline.ts";
export {
  ChartElementSchema,
  ChartSeriesSchema,
  ChartTextStyleSchema,
  ValueScaleSchema,
  CHART_KINDS,
} from "./features/chart/schema.ts";
export type {
  ChartElement,
  ChartKind,
  ChartSeries,
  ChartTextStyle,
  LegendPosition,
  LabelPosition,
  NumberFormat,
  ValueScale,
} from "./features/chart/schema.ts";
export type {
  ChartLegend,
  ChartOutline,
  ChartValue,
  ChartValueSeries,
} from "./features/chart/outline.ts";

export { DIAGNOSTIC_CODES } from "./diagnostics/codes.ts";
export type { DiagnosticCode } from "./diagnostics/codes.ts";
export type { Diagnostic, Result, Severity } from "./diagnostics/types.ts";

export { createMemoryAssetStore } from "./assets/memory_store.ts";
export { admitAsset } from "./assets/gate.ts";
export type { AdmittedAsset } from "./assets/gate.ts";
export { compareAssetRef } from "./assets/verify.ts";
export type {
  AssetGateOptions,
  AssetLimits,
  AssetRef,
  AssetStore,
  ImageProcessor,
} from "./assets/types.ts";
