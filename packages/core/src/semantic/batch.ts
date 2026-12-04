import type { DiagnosticCode } from "../diagnostics/codes.ts";
import type { DiagnosticSink } from "../diagnostics/result.ts";
import { ElementSchema, type Element, type NewElement } from "../features/index.ts";
import type { AssetMeta } from "../schema/asset.ts";
import type { Deck, Slide } from "../schema/deck.ts";
import { issuesToDiagnostics } from "../schema/issues.ts";
import { normalizeBySchema } from "../schema/walk.ts";
import { AssetResolver } from "./asset_resolver.ts";
import { IdIssuer } from "./id_issuer.ts";
import type { SlotContext, ThemeResolver } from "./slots/contract.ts";
import type { Template } from "./template/schema.ts";
import { TextFitter } from "./text_fitter.ts";
import type { TextMeasurer } from "./text/measure.ts";

/** What one operation created (04-semantic.md, `ApplyValue.created`). */
export interface Created {
  op: number;
  slide?: string;
  elements: string[];
}

export interface BatchOptions {
  template: Template | undefined;
  theme: ThemeResolver | undefined;
  assets: Readonly<Record<string, AssetMeta>>;
  measurer: TextMeasurer;
}

/**
 * State of one `apply` call: the working copy of the deck, the diagnostics sink and the
 * services operations share. Every operation handler works through it. Id allocation,
 * asset lookups and text fitting are separate services: `ids`, `assets`, `text`.
 */
export class Batch {
  readonly created: Created[] = [];

  readonly deck: Deck;
  readonly sink: DiagnosticSink;
  readonly options: BatchOptions;
  readonly ids: IdIssuer;
  readonly assets: AssetResolver;
  readonly text: TextFitter;

  constructor(deck: Deck, sink: DiagnosticSink, options: BatchOptions) {
    this.deck = deck;
    this.sink = sink;
    this.options = options;
    this.ids = new IdIssuer(deck);
    this.assets = new AssetResolver(deck, options.assets, sink);
    this.text = new TextFitter(options.measurer, sink);
  }

  report(
    code: DiagnosticCode,
    message: string,
    path: string,
    data?: Record<string, unknown>,
  ): void {
    this.sink.add(code, message, data === undefined ? { path } : { path, data });
  }

  failed(): boolean {
    return this.sink.hasErrors();
  }

  record(op: number, created: Omit<Created, "op">): void {
    if (created.slide !== undefined || created.elements.length > 0) {
      this.created.push({ op, ...created });
    }
  }

  /** The slide with `id`, existing before the batch; reports `op/unknown-slide`. */
  slide(id: string, path: string): { slide: Slide; index: number } | undefined {
    const index = this.ids.isIssued(id) ? -1 : this.deck.slides.findIndex((s) => s.id === id);
    if (index < 0) {
      this.report(
        "op/unknown-slide",
        `No slide ${id} (ids created in this batch are not addressable).`,
        path,
        {
          slide: id,
        },
      );
      return undefined;
    }
    return { slide: this.deck.slides[index] as Slide, index };
  }

  /** The element with `id`, existing before the batch; reports `op/unknown-element`. */
  element(id: string, path: string): { slide: Slide; element: Element; index: number } | undefined {
    if (!this.ids.isIssued(id)) {
      for (const slide of this.deck.slides) {
        const index = slide.elements.findIndex((e) => e.id === id);
        if (index >= 0) return { slide, element: slide.elements[index] as Element, index };
      }
    }
    this.report(
      "op/unknown-element",
      `No element ${id} (ids created in this batch are not addressable).`,
      path,
      {
        element: id,
      },
    );
    return undefined;
  }

  /** Checks `0 ≤ value ≤ max`; reports `op/index-out-of-range`. */
  position(value: number, max: number, path: string): boolean {
    if (value <= max) return true;
    this.report("op/index-out-of-range", `Position ${value} is outside 0…${max}.`, path, {
      value,
      max,
    });
    return false;
  }

  /**
   * The template for a semantic operation (04 "Контекст"): reports
   * `op/template-required` and `op/template-mismatch`; the first use writes the template
   * name into the deck.
   */
  useTemplate(path: string): { template: Template; theme: ThemeResolver } | undefined {
    const { template, theme } = this.options;
    if (template === undefined || theme === undefined) {
      this.report("op/template-required", "This operation needs context.template.", path);
      return undefined;
    }
    if (this.deck.template !== undefined && this.deck.template !== template.name) {
      this.report(
        "op/template-mismatch",
        `The deck was made with template "${this.deck.template}", not "${template.name}".`,
        path,
        { deck: this.deck.template, template: template.name },
      );
      return undefined;
    }
    if (template.size.w !== this.deck.size.w || template.size.h !== this.deck.size.h) {
      this.report("op/template-mismatch", "The template size differs from the deck size.", path, {
        deck: this.deck.size,
        template: template.size,
      });
      return undefined;
    }
    this.deck.template ??= template.name;
    return { template, theme };
  }

  /**
   * Gives a built element its id, normalizes the computed numbers and checks it against
   * the element schema. Problems are `op/invalid` at `mapPath(path inside the element)`.
   */
  finish(
    element: NewElement | Element,
    mapPath: (inner: string) => string,
    id?: string,
  ): Element | undefined {
    const { id: own, ...fields } = element as NewElement & { id?: string };
    const candidate = normalizeBySchema(ElementSchema, {
      id: id ?? own ?? this.ids.element(),
      ...fields,
    });
    const parsed = ElementSchema.safeParse(candidate);
    if (parsed.success) return candidate as Element;
    for (const d of issuesToDiagnostics(parsed.error.issues, candidate)) {
      this.report("op/invalid", d.message, mapPath(d.path ?? ""), { ...d.data, reason: d.code });
    }
    return undefined;
  }

  /** Services for slot kinds, reporting at `path`. */
  slotContext(path: string, theme: ThemeResolver | undefined): SlotContext {
    return {
      path,
      theme,
      report: (code, message, data) => this.report(code, message, path, data),
      asset: (id, at) => this.assets.meta(id, at),
      fitText: (body, box, fit) => this.text.fit(body, box, fit, path),
    };
  }
}
