/**
 * Feature contract, `export.ts` part (09-extensibility.md). The export entry point
 * creates one `ExportContext` per slide and asks the registered exporter of each
 * element's `type` for its `p:spTree` fragment.
 */
import type { DiagnosticSink } from "../diagnostics/result.ts";
import type * as units from "../internal/units.ts";
import type { XmlFragment } from "../internal/xml/index.ts";

export type Units = typeof units;

/**
 * DrawingML writers shared by feature exporters, the mirror of the readers re-exported by
 * `import/contract.ts`. Features reach `export/` only through this module.
 */
export {
  bodyProperties,
  fillProperties,
  hyperlinkClick,
  lineProperties,
  objectName,
  paragraphs,
  presetGeometry,
  solidFill,
  transform,
} from "./drawingml.ts";

/** Placeholder written for a shape role (06-export.md, "Плейсхолдеры"). */
export interface PlaceholderRef {
  /** `p:ph/@type`. */
  readonly type: string;
  /** `p:ph/@idx`. */
  readonly idx: number;
}

export interface ExportContext {
  /** Sink for diagnostics of this slide (e.g. `asset/missing`). Paths point into the deck. */
  readonly diagnostics: DiagnosticSink;

  /** Unit conversions; features never multiply by 12700 themselves. */
  readonly units: Units;

  /** Next `p:cNvPr/@id` of the slide: 2, 3, … in document order. */
  nextShapeId(): number;

  /**
   * Relationship of the current slide part to an external hyperlink. Returns the
   * `r:id`; the same URL yields the same id within the slide.
   */
  hyperlink(url: string): string;

  /** Relationship of the current slide part to another slide of the deck; returns the `r:id`. */
  slideLink(slideId: string): string;

  /**
   * Relationship to the media part of an asset (`/ppt/media/<AssetId>.<ext>`); the
   * part is written once per package however many elements use it. Returns the `r:id`.
   */
  media(assetId: string): string;

  /**
   * Registers an additional part (e.g. a chart) with its content type and a
   * relationship from the current slide. Returns the `r:id`. Part names are unique
   * (a duplicate throws). `content` is the root element; the XML declaration is added.
   */
  addPart(part: {
    name: string;
    contentType: string;
    relationshipType: string;
    content: XmlFragment;
  }): string;

  /**
   * Placeholder for a role (06-export.md, "Плейсхолдеры"). `title` is always
   * `{ type: "title", idx: 0 }` (write no `@idx` for 0). Each `body` call returns the next
   * index of the slide: 1, 2, 3, … in document order, so call it once per element.
   */
  placeholder(role: "title" | "body"): PlaceholderRef;
}

export interface FeatureExporter<E> {
  /**
   * Writes the element as one or more shape tree children. Pure apart from the
   * registrations made through `context`; equal inputs give byte-equal output.
   * All markup is produced by the internal/xml writer, never by string concatenation.
   */
  write(element: E, context: ExportContext): XmlFragment;
}
