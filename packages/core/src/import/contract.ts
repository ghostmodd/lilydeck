/**
 * Feature contract, `import.ts` part (09-extensibility.md). The import entry point
 * creates one `ImportContext` per slide and passes every node of the shape tree to the
 * registered importers in order; the first whose `matches` is true reads it.
 *
 * A feature never reads the archive, opens relationships or decodes pictures itself:
 * everything goes through the context.
 */
import type { AssetRef } from "../assets/types.ts";
import type { DiagnosticSink } from "../diagnostics/result.ts";
import type { NewElement } from "../features/index.ts";
import type { XmlNode } from "../internal/xml/index.ts";
import type { Link } from "../schema/common.ts";

/**
 * Shared OOXML vocabulary and pure helpers for feature importers (namespaces, attribute
 * parsing, string cleaning). Features import them from here, never from other files of
 * `import/`.
 */
export {
  GRAPHIC_DATA,
  NS,
  STRING_RULES,
  boolAttr,
  clamp,
  cleanFontName,
  cleanString,
  fillElement,
  firstOf,
  geometryOf,
  hasText,
  intAttr,
  nonVisual,
  nonVisualProps,
  placeholderOf,
  placeholderType,
  readFill,
} from "./ooxml.ts";
export type { ColorValue, FillChoice, ShapeGeometry, StringRule } from "./ooxml.ts";
/** DrawingML readers (fill, line, effects, text), the mirror of `export/drawingml.ts`. */
export {
  readCellText,
  readLine,
  readShapeFill,
  readStroke,
  readTextBody,
  reportEffects,
} from "./drawingml.ts";
import type { ColorValue } from "./ooxml.ts";

/** Rectangle and transform in slide coordinates, points and degrees. */
export interface PlacedBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

/** One relationship of the current slide part, already checked against the allow-list. */
export interface ImportRelationship {
  readonly id: string;
  /** Full relationship type URI. */
  readonly type: string;
  /** Resolved part name as in the archive (`ppt/media/image1.png`) or, if external, the raw target. */
  readonly target: string;
  readonly external: boolean;
}

export interface ImportContext {
  /**
   * Sink for the diagnostics of the node being read. Feature code reports losses
   * (`import/*-degraded`, `import/*-dropped`, `import/value-clamped`) here without a
   * `path` and never throws for bad input. The entry point then sets `path` to the first
   * element the node produced (to the slide when it produced none), adds `data.part`, and
   * merges repeated diagnostics with the same code (05-import.md, "Диагностики").
   */
  readonly diagnostics: DiagnosticSink;

  /** Cancellation; checked by the entry point between slides and inside long reads. */
  readonly signal?: AbortSignal;

  /**
   * Resolves the color choice inside `parent` (`a:srgbClr`, `a:schemeClr`, `a:sysClr`,
   * `a:prstClr`, `a:scrgbClr`, `a:hslClr` with modifiers) through the theme and color map
   * to `#RRGGBB` and an opacity in [0, 1] (0 only for a fully transparent color; the
   * caller removes such a fill). Returns undefined if `parent` holds no color.
   * Approximations report `import/color-fallback`. `placeholderColor` is the element
   * that holds the color choice standing in for `phClr` (the `a:fillRef` or `a:lnRef` of
   * `p:style` when `parent` comes from `themeStyle`).
   */
  resolveColor(parent: XmlNode, placeholderColor?: XmlNode): ColorValue | undefined;

  /**
   * Resolves a typeface (including theme references `+mj-lt`, `+mn-lt`, `+mj-ea`, …) to
   * a font name that passes the schema; a cleaned or replaced name reports
   * `import/text-degraded` (05-import.md, "Шрифты").
   */
  resolveFont(typeface: string): string;

  /**
   * Inheritance sources of a shape, nearest first: the shape itself, then the matching
   * placeholder of the layout and of the master (05-import.md, "Разворачивание
   * наследования"). Text level defaults are resolved with `textLevelSources`.
   */
  placeholderChain(shape: XmlNode): readonly XmlNode[];

  /**
   * Paragraph-level property sources (`a:lvlNpPr`) for list level `level` (0–8) of the
   * shape's text, nearest first: the shape's own `a:lstStyle`, the layout and master
   * placeholders' `a:lstStyle`, then the master text style of the placeholder kind (title
   * or body) or, for other shapes, the presentation default style and the master "other"
   * style (05-import.md, "Свойства текста", items 2–6).
   */
  textLevelSources(shape: XmlNode, level: number): readonly XmlNode[];

  /** Looks up a relationship of the current slide part; undefined if absent or broken. */
  relationship(id: string): ImportRelationship | undefined;

  /**
   * Reads the picture behind relationship `id` and passes it through the asset gate.
   * Undefined when the picture cannot be used; the reason is already reported
   * (`import/image-placeholder`, `import/external-link-dropped`, …).
   */
  acceptImage(id: string): Promise<AssetRef | undefined>;

  /**
   * Parsed chart part (`c:chartSpace`) behind relationship `id` of the current slide
   * (05-import.md, "Пакет"; 08-security.md): only a chart relationship of the slide part
   * itself, read under the part name rules and XML limits. The chart part's own
   * relationships (embedded or external workbook) are never opened. Undefined when the
   * chart cannot be read; the reason is already reported (`import/broken-relationship`,
   * `import/external-link-dropped`, `import/chart-dropped` for a chart outside the slide).
   */
  chartPart(id: string): Promise<XmlNode | undefined>;

  /**
   * Theme accent color `accent<(index mod 6) + 1>` as `#RRGGBB`, for default series colors
   * (features/chart.md, "Импорт"). A theme without that accent gives `#000000` with
   * `import/color-fallback`.
   */
  themeAccent(index: number): string;

  /**
   * Maps a box from the coordinate space of the enclosing groups to slide coordinates
   * (flip, then rotation, as in pptx). Identity outside groups.
   */
  place(box: PlacedBox): PlacedBox;

  /**
   * The node's rectangle in slide coordinates: the first `a:xfrm` (`p:xfrm` for a graphic
   * frame) along `placeholderChain`, through `place`, in points rounded to 0.01.
   * Undefined when no source has one; range checks are the caller's.
   */
  box(node: XmlNode): PlacedBox | undefined;

  /**
   * Link of an `a:hlinkClick` (05-import.md, 08-security.md "Правила содержимого"):
   * `{ url }` for an external `http:`, `https:` or `mailto:` target of at most 2048
   * characters, `{ slide }` for a jump to a slide of the deck. Anything else reports
   * `import/link-dropped` (or `import/broken-relationship`) and returns undefined.
   */
  link(hyperlink: XmlNode): Link | undefined;

  /**
   * Theme style matrix entry referenced by `p:style` (`a:fillRef`, `a:lnRef`,
   * `a:effectRef`, with the OOXML indices: 1… fill, 1001… background fill). Undefined for
   * index 0 or a missing entry.
   */
  themeStyle(kind: "fill" | "line" | "effect", index: number): XmlNode | undefined;

  /**
   * Definition `a:tblStyle` of the table style `styleId` from the table styles part of the
   * presentation (05-import.md, "Пакет"). The part is read once per import, on the first
   * call, under the part name rules and XML limits. Undefined when the presentation has no
   * such part, the style is not defined in it, or the relationship is broken (reported once
   * per import as `import/broken-relationship`; the caller uses built-in defaults).
   */
  tableStyle(styleId: string): Promise<XmlNode | undefined>;

  /**
   * Counts `units` (default 1) of work inside the element being read: paragraphs and runs
   * of text, table cells, chart points. Every few hundred units of the whole import it
   * yields to a macrotask and checks the abort signal, so an abort lands within a bounded
   * time however large one element is (05-import.md, "Конвейер"). Call it in every loop
   * whose length comes from the file.
   */
  pace(units?: number): Promise<void>;

  /**
   * Charges `count` table cells (rows × columns) or chart points (series × categories) to
   * the import limit `maxGridCells` before they are built; past the limit the import fails
   * with `limit/grid-cells` (08-security.md, "Лимиты"). Throws an internal failure that the
   * entry point turns into the result: never catch it.
   */
  chargeGridCells(count: number): void;

  /**
   * True the first time `key` is claimed on the current slide, false afterwards. For
   * one-per-slide rules, e.g. the title role of `shape`.
   */
  claim(key: string): boolean;
}

export interface FeatureImporter {
  /** Whether this feature handles the shape tree node. Pure; no diagnostics. */
  matches(node: XmlNode, context: ImportContext): boolean;
  /**
   * Zero, one or several elements without ids (the entry point assigns ids and
   * validates the final deck). Values outside schema limits are coerced with
   * `import/value-clamped` (05-import.md); unsupported content is dropped with a code.
   */
  read(node: XmlNode, context: ImportContext): Promise<NewElement[]>;
}
