/**
 * Placeholder matching and text style sources (05-import.md, "Разворачивание
 * наследования"): slide placeholder → layout placeholder by index, else by type; layout
 * placeholder → master placeholder by type, with `ctrTitle` = `title` and
 * `subTitle`, `obj` = `body`.
 */
import { attr, child, elements, is, type XmlNode } from "../internal/xml/index.ts";
import { NS, placeholderOf, placeholderType } from "./ooxml.ts";

export interface SlideLayers {
  /** `p:sldLayout` root, if the layout could be read. */
  readonly layout: XmlNode | undefined;
  /** `p:sldMaster` root, if the master could be read. */
  readonly master: XmlNode | undefined;
  /** `p:presentation/p:defaultTextStyle`. */
  readonly defaultTextStyle: XmlNode | undefined;
}

/** `p:cSld/p:spTree` of a slide, layout or master root. */
export function shapeTree(root: XmlNode | undefined): XmlNode | undefined {
  const cSld = root === undefined ? undefined : child(root, NS.p, "cSld");
  return cSld === undefined ? undefined : child(cSld, NS.p, "spTree");
}

/** Placeholder type with `ctrTitle` → `title`, `subTitle` and `obj` → `body`. */
export function normalizedType(type: string): string {
  if (type === "ctrTitle") return "title";
  if (type === "subTitle" || type === "obj") return "body";
  return type;
}

/** Shape tree nodes with `p:ph`, groups included. */
function placeholders(root: XmlNode | undefined): XmlNode[] {
  const found: XmlNode[] = [];
  const visit = (node: XmlNode, depth: number) => {
    for (const item of elements(node)) {
      if (is(item, NS.p, "grpSp") && depth < 16) visit(item, depth + 1);
      else if (placeholderOf(item) !== undefined) found.push(item);
    }
  };
  const tree = shapeTree(root);
  if (tree !== undefined) visit(tree, 0);
  return found;
}

function byType(type: string, candidates: readonly XmlNode[]): XmlNode | undefined {
  const wanted = normalizedType(type);
  return candidates.find((c) => {
    const ph = placeholderOf(c);
    return ph !== undefined && normalizedType(placeholderType(ph)) === wanted;
  });
}

export class Inheritance {
  private readonly layoutPlaceholders: XmlNode[];
  private readonly masterPlaceholders: XmlNode[];
  private readonly chains = new WeakMap<XmlNode, readonly XmlNode[]>();

  constructor(private readonly layers: SlideLayers) {
    this.layoutPlaceholders = placeholders(layers.layout);
    this.masterPlaceholders = placeholders(layers.master);
  }

  /** The shape, then its layout and master placeholders. */
  chain(shape: XmlNode): readonly XmlNode[] {
    const cached = this.chains.get(shape);
    if (cached !== undefined) return cached;
    const ph = placeholderOf(shape);
    const chain = [shape];
    if (ph !== undefined) {
      const idx = attr(ph, "idx");
      const layout =
        (idx === undefined
          ? undefined
          : this.layoutPlaceholders.find(
              (c) => (attr(placeholderOf(c) ?? c, "idx") ?? "0") === idx,
            )) ?? byType(placeholderType(ph), this.layoutPlaceholders);
      if (layout !== undefined) chain.push(layout);
      const typeSource = placeholderOf(layout ?? shape) ?? ph;
      const master = byType(placeholderType(typeSource), this.masterPlaceholders);
      if (master !== undefined) chain.push(master);
    }
    this.chains.set(shape, chain);
    return chain;
  }

  /** Effective placeholder type of a shape (its own, else the matched layout's), or undefined. */
  placeholderKind(shape: XmlNode): string | undefined {
    const ph = placeholderOf(shape);
    return ph === undefined ? undefined : normalizedType(placeholderType(ph));
  }

  /** `a:lvlNpPr` sources for `level`, nearest first (05-import.md, items 2–6). */
  levelSources(shape: XmlNode, level: number): XmlNode[] {
    const local = `lvl${level + 1}pPr`;
    const fromList = (list: XmlNode | undefined) =>
      list === undefined ? undefined : child(list, NS.a, local);
    const sources: (XmlNode | undefined)[] = this.chain(shape).map((node) => {
      const body = child(node, NS.p, "txBody");
      return fromList(body === undefined ? undefined : child(body, NS.a, "lstStyle"));
    });
    const txStyles =
      this.layers.master === undefined ? undefined : child(this.layers.master, NS.p, "txStyles");
    const masterStyle = (name: string) =>
      fromList(txStyles === undefined ? undefined : child(txStyles, NS.p, name));
    const kind = this.placeholderKind(shape);
    if (kind === undefined) {
      sources.push(fromList(this.layers.defaultTextStyle), masterStyle("otherStyle"));
    } else {
      sources.push(masterStyle(kind === "title" ? "titleStyle" : "bodyStyle"));
    }
    return sources.filter((s): s is XmlNode => s !== undefined);
  }
}
