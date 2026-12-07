/**
 * State of one `importPptx` call and the `ImportContext` built on it: images through
 * the gate (one asset per media part), hyperlinks, colors and fonts of the current slide.
 */
import type { AssetRef, AssetStore } from "../assets/types.ts";
import { createSink, diagnostic, type DiagnosticSink } from "../diagnostics/result.ts";
import type { DiagnosticCode } from "../diagnostics/codes.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import { yieldToMacrotask } from "../internal/macrotask.ts";
import {
  CONTENT_TYPE,
  NS,
  RELATIONSHIP_TYPE,
  SLIDE_JUMP_ACTION,
} from "../internal/ooxml/vocabulary.ts";
import { attr, children, is, type XmlNode } from "../internal/xml/index.ts";
import { partKey } from "../internal/zip/index.ts";
import type { AssetMeta } from "../schema/asset.ts";
import type { Link } from "../schema/common.ts";
import { UrlSchema } from "../schema/primitives.ts";
import { resolveColor, type ColorEnvironment } from "./color.ts";
import type { ImportContext, ImportRelationship, PlacedBox } from "./contract.ts";
import { placeInGroup, roundBox, type GroupFrame } from "./group.ts";
import type { Inheritance } from "./inheritance.ts";
import type { ImportLimits } from "./limits.ts";
import { cleanFontName } from "./ooxml.ts";
import { ImportFailure, type PackageReader, type Relationship } from "./package.ts";
import { themeStyle, themeTypeface, type Theme } from "./theme.ts";
import { readXfrm, xfrmOf } from "./xfrm.ts";

/**
 * Units of work inside elements between two yields to the event loop (`ImportSession.pace`):
 * paragraphs and runs of text, table cells, chart points (05-import.md, "Конвейер").
 */
export const WORK_UNITS_PER_YIELD = 512;

/** Outcome of one media part through the gate, cached per part. */
type ImageOutcome = { ref: AssetRef } | { reason: string };

/** A slide link whose target slide id is known only after ids are assigned. */
export interface PendingSlideLink {
  readonly link: { slide: string };
  readonly targetPart: string;
}

export class ImportSession {
  readonly assets = new Map<string, AssetMeta>();
  readonly pendingLinks: PendingSlideLink[] = [];
  /** Slide parts of the presentation (partKey), for slide jumps. */
  readonly slideParts = new Set<string>();
  /** Parsed themes by part key. */
  readonly themes = new Map<string, Theme>();
  /** The presentation part and its relationships; set by `importPptx` once it has read them. */
  presentation: PartScope | undefined;
  private readonly images = new Map<string, Promise<ImageOutcome>>();
  private readonly seen = new Set<string>();
  private tableStyles: Promise<ReadonlyMap<string, XmlNode>> | undefined;
  private work = 0;
  private gridCells = 0;

  constructor(
    readonly pkg: PackageReader,
    readonly store: AssetStore,
    readonly limits: ImportLimits,
    readonly signal: AbortSignal | undefined,
    /** Package-level and slide-level diagnostics, in order of discovery. */
    readonly diagnostics: DiagnosticSink,
  ) {}

  /** True the first time `key` is seen in this import (report-once bookkeeping). */
  once(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  /** The media part behind an image relationship, through the gate; one gate pass per part. */
  async image(
    rel: Relationship | undefined,
    relId: string,
    sourcePart: string,
    sink: DiagnosticSink,
  ): Promise<{ ref: AssetRef } | { reason: string }> {
    if (rel === undefined || rel.broken) {
      sink.add("import/broken-relationship", `Picture relationship ${relId} is invalid.`, {
        data: {
          part: sourcePart,
          relationship: relId,
          ...(rel === undefined ? {} : { target: rel.target }),
        },
      });
      return { reason: "import/broken-relationship" };
    }
    if (rel.external) {
      sink.add("import/external-link-dropped", "External picture dropped.", {
        data: { part: sourcePart, relationship: relId },
      });
      return { reason: "import/external-link-dropped" };
    }
    if (rel.type !== RELATIONSHIP_TYPE.image) return { reason: "not an image relationship" };
    const key = partKey(rel.target);
    let outcome = this.images.get(key);
    if (outcome === undefined) {
      outcome = this.gate(rel.target, sink);
      this.images.set(key, outcome);
    }
    const result = await outcome;
    if ("ref" in result) this.assets.set(result.ref.id, result.ref.meta);
    return result;
  }

  /**
   * Counts `units` of work inside an element; every `WORK_UNITS_PER_YIELD` units yields to
   * a macrotask and checks the abort signal (`import/aborted`). One counter per import.
   */
  async pace(units = 1): Promise<void> {
    this.work += units;
    if (this.work < WORK_UNITS_PER_YIELD) return;
    this.work = 0;
    await yieldToMacrotask();
    this.pkg.checkAborted();
  }

  /**
   * Charges `count` table cells or chart points to `maxGridCells` before they are built;
   * past the limit the import fails with `limit/grid-cells` (08-security.md, "Лимиты").
   */
  chargeGridCells(count: number): void {
    this.gridCells += Math.max(count, 0);
    if (this.gridCells <= this.limits.maxGridCells) return;
    throw new ImportFailure([
      diagnostic("limit/grid-cells", "Too many table cells and chart points.", {
        data: { limit: this.limits.maxGridCells },
      }),
    ]);
  }

  /**
   * `a:tblStyle` by style id from the table styles part of the presentation (05-import.md,
   * "Пакет"); the part is read on the first call and kept for the import.
   */
  async tableStyle(styleId: string): Promise<XmlNode | undefined> {
    this.tableStyles ??= this.readTableStyles();
    return (await this.tableStyles).get(styleId);
  }

  private async readTableStyles(): Promise<ReadonlyMap<string, XmlNode>> {
    const styles = new Map<string, XmlNode>();
    const source = this.presentation;
    const rel =
      source === undefined
        ? undefined
        : [...source.rels.values()].find((r) => r.type === RELATIONSHIP_TYPE.tableStyles);
    if (source === undefined || rel === undefined) return styles;
    const typed =
      !rel.broken &&
      !rel.external &&
      (await this.pkg.contentType(rel.target)) === CONTENT_TYPE.tableStyles;
    const root = typed ? await this.pkg.xml(rel.target) : undefined;
    if (root === undefined || !is(root, NS.a, "tblStyleLst")) {
      // 05-import.md, "Недействительные связи": the styles count as absent.
      this.diagnostics.add(
        "import/broken-relationship",
        "Table styles relationship is invalid; built-in defaults are used instead.",
        {
          data: {
            part: source.part,
            relationshipType: rel.type,
            relationship: rel.id,
            target: rel.target,
          },
        },
      );
      return styles;
    }
    for (const style of children(root, NS.a, "tblStyle")) {
      const id = attr(style, "styleId");
      if (id !== undefined && !styles.has(id)) styles.set(id, style);
    }
    return styles;
  }

  private async gate(part: string, sink: DiagnosticSink): Promise<ImageOutcome> {
    const bytes = await this.pkg.bytes(part);
    if (bytes === undefined) {
      sink.add("import/broken-relationship", "Picture part is missing from the package.", {
        data: { target: part },
      });
      return { reason: "import/broken-relationship" };
    }
    const put = await this.store.put(bytes);
    if (!put.ok) {
      return {
        reason: put.diagnostics.find((d) => d.severity === "error")?.code ?? "asset/corrupt",
      };
    }
    // Info diagnostics of the gate (`asset/converted`, `asset/metadata-removed`), once per part.
    sink.pushAll(
      put.diagnostics.filter((d) => d.severity !== "error").map((d) => withData(d, { part })),
    );
    return { ref: put.value };
  }
}

function withData(d: Diagnostic, data: Record<string, unknown>): Diagnostic {
  return { ...d, data: { ...data, ...d.data } };
}

/** What a context needs to know about the slide being imported. */
export interface SlideScope {
  readonly session: ImportSession;
  /** The slide part; charts are followed only from it (05-import.md, "Пакет"). */
  readonly part: string;
  readonly theme: Theme;
  readonly colors: ColorEnvironment;
  readonly inheritance: Inheritance;
  readonly claims: Set<string>;
}

/** The part whose shape tree is walked: the slide, its layout or its master (decor). */
export interface PartScope {
  readonly part: string;
  readonly rels: ReadonlyMap<string, Relationship>;
}

export function createContext(
  slide: SlideScope,
  scope: PartScope,
  frames: readonly GroupFrame[],
  sink: DiagnosticSink = createSink(),
): ImportContext {
  const { session, theme } = slide;
  const report = (code: DiagnosticCode, message: string, data: Record<string, unknown> = {}) =>
    sink.add(code, message, { data: { part: scope.part, ...data } });

  const cleanedFonts = new Map<string, ReturnType<typeof cleanFontName>>();

  const relationship = (id: string): ImportRelationship | undefined => {
    const rel = scope.rels.get(id);
    if (rel === undefined || rel.broken) return undefined;
    return { id: rel.id, type: rel.type, target: rel.target, external: rel.external };
  };

  const place = (box: PlacedBox): PlacedBox => {
    let placed = box;
    for (let i = frames.length - 1; i >= 0; i--)
      placed = placeInGroup(placed, frames[i] as GroupFrame);
    return roundBox(placed);
  };

  const context: ImportContext = {
    diagnostics: sink,
    ...(session.signal === undefined ? {} : { signal: session.signal }),
    resolveColor(parent, placeholderColor) {
      let reported = false;
      return resolveColor(
        parent,
        slide.colors,
        (reason) => {
          if (!reported)
            report("import/color-fallback", `Color approximated: ${reason}.`, { reason });
          reported = true;
        },
        placeholderColor,
      );
    },
    resolveFont(typeface) {
      const name = themeTypeface(theme, typeface);
      // Theme names repeat on every run without a:latin; clean each name once.
      let cleaned = cleanedFonts.get(name);
      if (cleaned === undefined) {
        cleaned = cleanFontName(name);
        cleanedFonts.set(name, cleaned);
      }
      if (cleaned.degraded) {
        report("import/text-degraded", "Font name does not fit the schema.", {
          font: name.slice(0, 100),
        });
      }
      return cleaned.value;
    },
    placeholderChain: (shape) => slide.inheritance.chain(shape),
    textLevelSources: (shape, level) => slide.inheritance.levelSources(shape, level),
    relationship,
    async acceptImage(id) {
      const outcome = await session.image(scope.rels.get(id), id, scope.part, sink);
      if ("ref" in outcome) return outcome.ref;
      if (outcome.reason !== "import/external-link-dropped") {
        report("import/image-placeholder", "Picture replaced by a placeholder.", {
          reason: outcome.reason,
        });
      }
      return undefined;
    },
    async chartPart(id) {
      const rel = scope.rels.get(id);
      if (scope.part !== slide.part) {
        report("import/chart-dropped", "Chart outside the slide dropped.", {
          reason: "not-on-slide",
        });
        return undefined;
      }
      if (rel?.external === true) {
        report("import/external-link-dropped", "Chart linked from outside the file dropped.", {
          relationship: id,
        });
        return undefined;
      }
      // The chart part's own relationships (workbooks) are never read (08-security.md).
      // The content type is checked first: another part (an OLE binary) is not parsed.
      const root =
        rel === undefined ||
        rel.broken ||
        rel.type !== RELATIONSHIP_TYPE.chart ||
        (await session.pkg.contentType(rel.target)) !== CONTENT_TYPE.chart
          ? undefined
          : await session.pkg.xml(rel.target);
      if (root === undefined || !is(root, NS.c, "chartSpace")) {
        report("import/broken-relationship", `Chart relationship ${id} is invalid.`, {
          relationship: id,
          ...(rel === undefined ? {} : { target: rel.target }),
        });
        return undefined;
      }
      return root;
    },
    themeAccent(index) {
      const entry = theme.scheme.get(`accent${(((index % 6) + 6) % 6) + 1}`);
      const color = entry === undefined ? undefined : context.resolveColor(entry);
      if (color !== undefined) return color.color;
      report("import/color-fallback", "Theme accent color is missing.", { reason: "accent" });
      return "#000000";
    },
    place,
    box(node) {
      for (const source of slide.inheritance.chain(node)) {
        const xfrm = xfrmOf(source);
        const box = xfrm === undefined ? undefined : readXfrm(xfrm);
        if (box !== undefined) return source === node ? place(box) : roundBox(box);
      }
      return undefined;
    },
    link(hyperlink) {
      return readLink(hyperlink, scope, session, report);
    },
    themeStyle: (kind, index) => themeStyle(theme, kind, index),
    tableStyle: (styleId) => session.tableStyle(styleId),
    pace: (units) => session.pace(units),
    chargeGridCells: (count) => session.chargeGridCells(count),
    claim(key) {
      if (slide.claims.has(key)) return false;
      slide.claims.add(key);
      return true;
    },
  };
  return context;
}

function readLink(
  hyperlink: XmlNode,
  scope: PartScope,
  session: ImportSession,
  report: (code: DiagnosticCode, message: string, data?: Record<string, unknown>) => void,
): Link | undefined {
  const action = attr(hyperlink, "action") ?? "";
  const id = attr(hyperlink, "id", NS.r) ?? "";
  if (action !== "" && action !== SLIDE_JUMP_ACTION) {
    report("import/link-dropped", "Link with an unsupported action dropped.", {
      action: action.slice(0, 200),
    });
    return undefined;
  }
  if (id === "") {
    if (action !== "")
      report("import/link-dropped", "Slide jump without a target dropped.", { action });
    return undefined;
  }
  const rel = scope.rels.get(id);
  if (rel === undefined || rel.broken) {
    report("import/broken-relationship", `Hyperlink relationship ${id} is invalid.`, {
      relationship: id,
    });
    return undefined;
  }
  if (action === SLIDE_JUMP_ACTION) {
    if (
      rel.external ||
      rel.type !== RELATIONSHIP_TYPE.slide ||
      !session.slideParts.has(partKey(rel.target))
    ) {
      report("import/link-dropped", "Slide jump to a slide outside the deck dropped.", {
        relationship: id,
      });
      return undefined;
    }
    const link = { slide: "s1" };
    session.pendingLinks.push({ link, targetPart: rel.target });
    return link;
  }
  const url = rel.target;
  if (
    !rel.external ||
    rel.type !== RELATIONSHIP_TYPE.hyperlink ||
    !UrlSchema.safeParse(url).success
  ) {
    report("import/link-dropped", "Link with a disallowed address dropped.", {
      url: url.slice(0, 200),
    });
    return undefined;
  }
  return { url };
}
