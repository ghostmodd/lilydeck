/**
 * One slide (05-import.md, "Обход слайда"): layout, master and theme, background,
 * decor of the master and the layout, the shape tree through the feature importers,
 * notes, hidden flag and animations.
 */
import { appendPointer, pointer } from "../diagnostics/pointer.ts";
import { createSink, diagnostic } from "../diagnostics/result.ts";
import type { DiagnosticCode } from "../diagnostics/codes.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import type { NewElement } from "../features/index.ts";
import { yieldToMacrotask } from "../internal/macrotask.ts";
import { RELATIONSHIP_TYPE } from "../internal/ooxml/vocabulary.ts";
import {
  attr,
  child,
  elements,
  is,
  localName,
  textContent,
  type XmlNode,
} from "../internal/xml/index.ts";
import { partKey } from "../internal/zip/index.ts";
import type { Background } from "../schema/common.ts";
import { LIMITS } from "../schema/limits.ts";
import { colorMap, type ColorEnvironment } from "./color.ts";
import type { ImportContext } from "./contract.ts";
import type { GroupFrame } from "./group.ts";
import { Inheritance, shapeTree } from "./inheritance.ts";
import {
  GRAPHIC_DATA,
  NS,
  STRING_RULES,
  boolAttr,
  cleanString,
  fillElement,
  nonVisualProps,
  placeholderOf,
  placeholderType,
  readFill,
} from "./ooxml.ts";
import { ImportFailure, type Relationship } from "./package.ts";
import { IMPORTERS } from "./registry.ts";
import { droppedRelationship } from "./relationships.ts";
import { createContext, type ImportSession, type PartScope, type SlideScope } from "./session.ts";
import { EMPTY_THEME, readTheme, type Theme } from "./theme.ts";
import { readGroupFrame } from "./xfrm.ts";

/** A slide before ids are assigned. */
export interface ImportedSlide {
  readonly part: string;
  /** `p:cSld/@name`, for id restoration. */
  readonly name: string | undefined;
  readonly background: Background;
  readonly elements: NewElement[];
  /** `p:cNvPr/@name` of the node each element came from, for id restoration. */
  readonly elementNames: (string | undefined)[];
  readonly notes: string | undefined;
}

interface Layer {
  readonly root: XmlNode | undefined;
  readonly scope: PartScope;
}

const NO_RELS: ReadonlyMap<string, Relationship> = new Map();
const MAX_GROUP_DEPTH = 64;
/** Shape tree nodes between yields to the event loop, so that an abort lands within a slide. */
const NODES_PER_YIELD = 32;

/** Reads the slide at `part`; undefined when the part is not a slide (reported). */
export async function importSlide(
  session: ImportSession,
  part: string,
  slideIndex: number,
  defaultTextStyle: XmlNode | undefined,
): Promise<ImportedSlide | undefined> {
  const slidePath = pointer("slides", slideIndex);
  const root = await session.pkg.xml(part);
  if (root === undefined || !is(root, NS.p, "sld")) {
    session.diagnostics.add("import/broken-relationship", "Slide part is not a slide; skipped.", {
      data: { part },
    });
    return undefined;
  }
  const slideRels = await scannedRels(session, part);
  const layout = await follow(session, part, slideRels, RELATIONSHIP_TYPE.slideLayout, "sldLayout");
  // Without a layout there is no way to its master; that loss is already reported.
  const master: Layer =
    layout.root === undefined
      ? layout
      : await follow(
          session,
          layout.scope.part,
          layout.scope.rels,
          RELATIONSHIP_TYPE.slideMaster,
          "sldMaster",
        );
  const theme = await readThemeOf(session, master);
  const colors: ColorEnvironment = {
    scheme: theme.scheme,
    map: colorMap(
      overrideMap(root),
      colorMap(
        overrideMap(layout.root),
        colorMap(master.root === undefined ? undefined : child(master.root, NS.p, "clrMap")),
      ),
    ),
  };
  const scope: SlideScope = {
    session,
    part,
    theme,
    colors,
    inheritance: new Inheritance({ layout: layout.root, master: master.root, defaultTextStyle }),
    claims: new Set(),
  };
  const slideLayer: Layer = { root, scope: { part, rels: slideRels } };

  if (boolAttr(root, "show") === false) {
    session.diagnostics.add("import/hidden-slide", "Hidden slide imported as a regular slide.", {
      path: slidePath,
      data: { part },
    });
  }
  if (hasAnimations(root)) {
    session.diagnostics.add("import/animation-dropped", "Animations and transitions dropped.", {
      path: slidePath,
      data: { part },
    });
  }

  const background = await readBackground(scope, [slideLayer, layout, master], slidePath);

  const walker = new TreeWalker(session, scope, slideIndex);
  const showMaster = boolAttr(root, "showMasterSp") !== false;
  if (showMaster && boolAttr(layout.root, "showMasterSp") !== false) {
    await walker.walk(shapeTree(master.root), master.scope, [], true, 0);
  }
  if (showMaster) await walker.walk(shapeTree(layout.root), layout.scope, [], true, 0);
  await walker.walk(shapeTree(root), slideLayer.scope, [], false, 0);

  const cSld = child(root, NS.p, "cSld");
  return {
    part,
    name: cSld === undefined ? undefined : attr(cSld, "name"),
    background,
    elements: walker.elements,
    elementNames: walker.names,
    notes: await readNotes(session, part, slideRels, slidePath),
  };
}

/** Relationships of a part; on first sight, dropped content is reported once per part and code. */
async function scannedRels(
  session: ImportSession,
  part: string,
): Promise<ReadonlyMap<string, Relationship>> {
  const rels = await session.pkg.rels(part);
  scanDropped(session, part, rels);
  return rels;
}

/** Reports relationships to dropped content (05-import.md, "Пакет"), once per part and code. */
export function scanDropped(
  session: ImportSession,
  part: string,
  rels: ReadonlyMap<string, Relationship>,
): void {
  if (!session.once(`scan ${partKey(part)}`)) return;
  const codes = new Set<DiagnosticCode>();
  for (const rel of rels.values()) {
    const code = droppedRelationship(rel.type, rel.external);
    if (code !== undefined) codes.add(code);
  }
  for (const code of codes) {
    session.diagnostics.add(code, `Unsupported content dropped (${code}).`, { data: { part } });
  }
}

/** Follows the first relationship of `type` to a part whose root is `p:<rootName>`. */
async function follow(
  session: ImportSession,
  source: string,
  rels: ReadonlyMap<string, Relationship>,
  type: string,
  rootName: string,
  rootNs: string = NS.p,
): Promise<Layer> {
  const rel = [...rels.values()].find((r) => r.type === type);
  const missing: Layer = { root: undefined, scope: { part: rel?.target ?? "", rels: NO_RELS } };
  if (rel === undefined || rel.broken || rel.external) {
    reportBroken(session, source, rel, type);
    return missing;
  }
  const root = await session.pkg.xml(rel.target, true);
  if (root === undefined || !is(root, rootNs, rootName)) {
    reportBroken(session, source, rel, type);
    return missing;
  }
  return { root, scope: { part: rel.target, rels: await scannedRels(session, rel.target) } };
}

function reportBroken(
  session: ImportSession,
  source: string,
  rel: Relationship | undefined,
  type: string,
): void {
  if (!session.once(`broken ${partKey(source)} ${type}`)) return;
  session.diagnostics.add(
    "import/broken-relationship",
    "Relationship is invalid; built-in defaults are used instead.",
    {
      data: {
        part: source,
        relationshipType: type,
        ...(rel === undefined ? {} : { relationship: rel.id, target: rel.target }),
      },
    },
  );
}

async function readThemeOf(session: ImportSession, master: Layer): Promise<Theme> {
  if (master.root === undefined) return EMPTY_THEME;
  const layer = await follow(
    session,
    master.scope.part,
    master.scope.rels,
    RELATIONSHIP_TYPE.theme,
    "theme",
    NS.a,
  );
  if (layer.root === undefined) return EMPTY_THEME;
  const key = partKey(layer.scope.part);
  let theme = session.themes.get(key);
  if (theme === undefined) {
    theme = readTheme(layer.root);
    session.themes.set(key, theme);
  }
  return theme;
}

/** `p:clrMapOvr/a:overrideClrMapping` of a slide or layout. */
function overrideMap(root: XmlNode | undefined): XmlNode | undefined {
  const ovr = root === undefined ? undefined : child(root, NS.p, "clrMapOvr");
  return ovr === undefined ? undefined : child(ovr, NS.a, "overrideClrMapping");
}

function hasAnimations(root: XmlNode): boolean {
  if (child(root, NS.p, "timing") !== undefined || child(root, NS.p, "transition") !== undefined) {
    return true;
  }
  return elements(root).some(
    (c) =>
      is(c, NS.mc, "AlternateContent") &&
      elements(c).some((branch) => elements(branch).some((n) => is(n, NS.p, "transition"))),
  );
}

/** Background from the first source that defines it (05-import.md, "Фон"). */
async function readBackground(
  scope: SlideScope,
  layers: readonly Layer[],
  slidePath: string,
): Promise<Background> {
  const white: Background = { color: "#FFFFFF" };
  for (const layer of layers) {
    const cSld = layer.root === undefined ? undefined : child(layer.root, NS.p, "cSld");
    const bg = cSld === undefined ? undefined : child(cSld, NS.p, "bg");
    if (bg === undefined) continue;
    const sink = createSink();
    const context = createContext(scope, layer.scope, [], sink);
    const degraded = (reason: string) =>
      sink.add("import/fill-degraded", `Background simplified: ${reason}.`, {
        data: { part: layer.scope.part, reason },
      });
    let result: Background = white;
    const ref = child(bg, NS.p, "bgRef");
    const props = child(bg, NS.p, "bgPr");
    if (ref !== undefined) {
      result = { color: context.resolveColor(ref)?.color ?? "#FFFFFF" };
    } else if (props !== undefined) {
      const fill = fillElement(props);
      const choice =
        fill === undefined ? undefined : readFill(fill, (p) => context.resolveColor(p));
      if (choice?.kind === "solid") {
        result = { color: choice.color?.color ?? "#FFFFFF" };
      } else if (choice?.kind === "gradient" || choice?.kind === "pattern") {
        degraded(choice.kind);
        result = { color: choice.color?.color ?? "#FFFFFF" };
      } else if (choice?.kind === "picture") {
        const blip = child(choice.node, NS.a, "blip");
        const id = blip === undefined ? undefined : attr(blip, "embed", NS.r);
        const outcome =
          id === undefined
            ? { reason: "no embedded picture" }
            : await scope.session.image(layer.scope.rels.get(id), id, layer.scope.part, sink);
        if ("ref" in outcome) result = { image: outcome.ref.id };
        else degraded(`picture: ${outcome.reason}`);
      }
    }
    for (const d of sink.diagnostics) scope.session.diagnostics.push({ path: slidePath, ...d });
    return result;
  }
  return white;
}

/** Speaker notes: the body placeholder of the notes slide, paragraphs joined by `\n`. */
async function readNotes(
  session: ImportSession,
  part: string,
  rels: ReadonlyMap<string, Relationship>,
  slidePath: string,
): Promise<string | undefined> {
  const rel = [...rels.values()].find((r) => r.type === RELATIONSHIP_TYPE.notesSlide);
  if (rel === undefined) return undefined;
  if (rel.broken || rel.external) {
    reportBroken(session, part, rel, RELATIONSHIP_TYPE.notesSlide);
    return undefined;
  }
  const root = await session.pkg.xml(rel.target);
  const body = (function find(node: XmlNode | undefined, depth: number): XmlNode | undefined {
    for (const item of node === undefined ? [] : elements(node)) {
      if (is(item, NS.p, "grpSp") && depth < MAX_GROUP_DEPTH) {
        const found = find(item, depth + 1);
        if (found !== undefined) return found;
      }
      const ph = placeholderOf(item);
      if (ph !== undefined && placeholderType(ph) === "body") return item;
    }
    return undefined;
  })(shapeTree(root), 0);
  const txBody = body === undefined ? undefined : child(body, NS.p, "txBody");
  if (txBody === undefined) return undefined;
  const raw = elements(txBody)
    .filter((p) => is(p, NS.a, "p"))
    .map((p) =>
      elements(p)
        .map((n) =>
          is(n, NS.a, "br") ? "\n" : is(n, NS.a, "r") || is(n, NS.a, "fld") ? textOf(n) : "",
        )
        .join(""),
    )
    .join("\n");
  const cleaned = cleanString(raw, STRING_RULES.notes);
  if (cleaned.clamped) {
    session.diagnostics.add("import/value-clamped", "Notes cut to the schema limits.", {
      path: appendPointer(slidePath, "notes"),
      data: { field: "notes", length: raw.length, max: LIMITS.notesLength },
    });
  }
  return cleaned.value;
}

function textOf(run: XmlNode): string {
  const t = child(run, NS.a, "t");
  return t === undefined ? "" : textContent(t);
}

/** Walks shape trees of one slide, flattening groups and calling the feature importers. */
class TreeWalker {
  readonly elements: NewElement[] = [];
  readonly names: (string | undefined)[] = [];
  private readonly slidePath: string;
  private visited = 0;

  constructor(
    private readonly session: ImportSession,
    private readonly scope: SlideScope,
    slideIndex: number,
  ) {
    this.slidePath = pointer("slides", slideIndex);
  }

  async walk(
    tree: XmlNode | undefined,
    part: PartScope,
    frames: readonly GroupFrame[],
    decor: boolean,
    depth: number,
  ): Promise<void> {
    if (tree === undefined) return;
    for (const node of elements(tree)) {
      if (++this.visited % NODES_PER_YIELD === 0) await yieldToMacrotask();
      this.session.pkg.checkAborted();
      if (is(node, NS.p, "grpSp")) {
        if (depth >= MAX_GROUP_DEPTH) {
          this.drop("group", part);
          continue;
        }
        this.report("import/group-flattened", "Group flattened into its elements.", part);
        const frame = readGroupFrame(node);
        await this.walk(
          node,
          part,
          frame === undefined ? frames : [...frames, frame],
          decor,
          depth + 1,
        );
      } else if (is(node, NS.mc, "AlternateContent")) {
        const fallback = child(node, NS.mc, "Fallback");
        if (fallback === undefined) this.drop("alternate-content", part);
        else await this.walk(fallback, part, frames, decor, depth + 1);
      } else if (is(node, NS.p, "contentPart")) {
        this.drop("content-part", part);
      } else if (isShapeNode(node)) {
        if (decor && placeholderOf(node) !== undefined) continue;
        await this.importNode(node, part, frames);
      }
    }
  }

  private async importNode(
    node: XmlNode,
    part: PartScope,
    frames: readonly GroupFrame[],
  ): Promise<void> {
    const sink = createSink();
    const context: ImportContext = createContext(this.scope, part, frames, sink);
    const importer = IMPORTERS.find((candidate) => candidate.matches(node, context));
    const first = this.elements.length;
    if (importer === undefined) {
      sink.add("import/element-dropped", "Unsupported element dropped.", {
        data: { kind: kindOf(node) },
      });
    } else {
      for (const element of await importer.read(node, context)) {
        if (!inRange(element)) {
          sink.add("import/element-dropped", "Element position or size is out of range.", {
            data: { kind: element.type, reason: "out-of-range" },
          });
          continue;
        }
        this.elements.push(element);
        this.names.push(this.elements.length - 1 === first ? nameOf(node) : undefined);
      }
    }
    const target =
      this.elements.length > first
        ? appendPointer(this.slidePath, "elements", first)
        : this.slidePath;
    this.session.diagnostics.pushAll(merge(sink.diagnostics, target, part.part));
    if (this.elements.length > this.session.limits.maxElementsPerSlide) {
      throw new ImportFailure([
        diagnostic("limit/elements", "Too many elements on a slide.", {
          path: this.slidePath,
          data: { limit: this.session.limits.maxElementsPerSlide },
        }),
      ]);
    }
  }

  private drop(kind: string, part: PartScope): void {
    this.session.diagnostics.add("import/element-dropped", "Unsupported element dropped.", {
      path: this.slidePath,
      data: { part: part.part, kind },
    });
  }

  private report(code: DiagnosticCode, message: string, part: PartScope): void {
    this.session.diagnostics.add(code, message, {
      path: this.slidePath,
      data: { part: part.part },
    });
  }
}

const SHAPE_NODES = ["sp", "cxnSp", "pic", "graphicFrame"];

function isShapeNode(node: XmlNode): boolean {
  return SHAPE_NODES.some((name) => is(node, NS.p, name));
}

/** `data.kind` of a dropped node: the graphic frame's content, else the element name. */
function kindOf(node: XmlNode): string {
  if (is(node, NS.p, "graphicFrame")) {
    const graphic = child(node, NS.a, "graphic");
    const data = graphic === undefined ? undefined : child(graphic, NS.a, "graphicData");
    const uri = data === undefined ? undefined : attr(data, "uri");
    const known = Object.entries(GRAPHIC_DATA).find(([, value]) => value === uri);
    return known === undefined ? "graphic-frame" : known[0];
  }
  return localName(node.name);
}

function nameOf(node: XmlNode): string | undefined {
  const props = nonVisualProps(node);
  return props === undefined ? undefined : attr(props, "name");
}

/** Coordinates and sizes inside the schema ranges (05-import.md, "Приведение…"). */
function inRange(element: NewElement): boolean {
  const { position, extent } = LIMITS;
  return (
    element.x >= position.min &&
    element.x <= position.max &&
    element.y >= position.min &&
    element.y <= position.max &&
    element.w >= extent.min &&
    element.w <= extent.max &&
    element.h >= extent.min &&
    element.h <= extent.max
  );
}

/**
 * Diagnostics of one node: the element path where none is set, `data.part`, and one
 * diagnostic per code (repeats counted in `data.count`).
 */
function merge(diagnostics: readonly Diagnostic[], path: string, part: string): Diagnostic[] {
  const byCode = new Map<string, Diagnostic>();
  const result: Diagnostic[] = [];
  for (const d of diagnostics) {
    const item: Diagnostic = { ...d, path: d.path ?? path, data: { part, ...d.data } };
    const key = `${item.code} ${item.path ?? ""}`;
    const earlier = byCode.get(key);
    if (earlier === undefined) {
      byCode.set(key, item);
      result.push(item);
    } else {
      earlier.data = { ...earlier.data, count: Number(earlier.data?.["count"] ?? 1) + 1 };
    }
  }
  return result;
}
