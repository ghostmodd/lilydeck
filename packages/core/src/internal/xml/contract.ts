// Public contract of internal/xml: node model, limits, writer types.
import type { XmlLimits } from "../../schema/limit_options.ts";

/**
 * Namespace bindings in effect for an element: the element's own declarations (prefix →
 * URI, `""` = default namespace) chained to the scope of the nearest declaring ancestor.
 * Elements without declarations share their parent's scope, so memory is linear in the
 * number of declarations and a lookup walks at most `maxXmlDepth` links. Resolve prefixes
 * with `lookupNamespace` from `query.ts`.
 */
export interface XmlNsScope {
  readonly declarations: ReadonlyMap<string, string>;
  readonly parent: XmlNsScope | undefined;
}

/**
 * Element. `name` and attribute keys are qualified names exactly as in the source
 * (`p:sp`, `r:id`), so they must never be matched literally: use the namespace-aware
 * helpers from `query.ts`, which resolve prefixes through `scope`.
 * `attrs` is a null-prototype record, in document order, including `xmlns` declarations.
 */
export interface XmlNode {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly XmlChild[];
  /**
   * Namespace bindings in effect for this element, set by `parseXml`. Optional so that
   * hand-built nodes stay valid; without it only the node's own `xmlns` attributes resolve.
   */
  readonly scope?: XmlNsScope;
}

/** Character data (text and CDATA merged), entities already decoded. */
export interface XmlText {
  readonly text: string;
}

export type XmlChild = XmlNode | XmlText;

declare const fragmentBrand: unique symbol;

/** Well-formed, already escaped XML produced only by the writer in `write.ts`. */
export type XmlFragment = string & { readonly [fragmentBrand]: true };

/** XML limits: a subset of `ImportLimits` (08-security "Лимиты"); defaults live in the root. */
export { DEFAULT_XML_LIMITS, type XmlLimits } from "../../schema/limit_options.ts";

export interface ParseXmlOptions {
  /** Validated strictly: a bad value or name is a `schema/*` error with `data.source = "options"`. */
  readonly limits?: Partial<XmlLimits>;
  /** Part name, copied into `data.part` of every diagnostic. */
  readonly part?: string;
}

export interface ParseXmlAsyncOptions extends ParseXmlOptions {
  /** Checked between chunks of the document; aborted: `import/aborted`. */
  readonly signal?: AbortSignal;
}
