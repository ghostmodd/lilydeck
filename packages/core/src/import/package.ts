/**
 * Package access for the importer (05-import.md, "Пакет"): lazy part reads under the
 * import limits, parsed XML, relationships, content types. Every part is inflated at
 * most once; layouts, masters and themes are cached, slides are not.
 */
import { diagnostic } from "../diagnostics/result.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import {
  DEFAULT_XML_LIMITS,
  attr,
  children,
  is,
  isElement,
  parseXmlAsync,
  type XmlNode,
} from "../internal/xml/index.ts";
import { pickLimits } from "../schema/limit_options.ts";
import { NS } from "../internal/ooxml/vocabulary.ts";
import { partKey, relsPartName, resolvePartName, type ZipArchive } from "../internal/zip/index.ts";
import type { ImportLimits } from "./limits.ts";

/** Internal control flow: a fatal diagnostic that ends the import. Never leaves `importPptx`. */
export class ImportFailure extends Error {
  constructor(readonly diagnostics: Diagnostic[]) {
    super(diagnostics[0]?.message ?? "Import failed.");
  }
}

export interface Relationship {
  readonly id: string;
  readonly type: string;
  /** Resolved part name for internal targets, the raw target for external ones. */
  readonly target: string;
  readonly external: boolean;
  /** Internal target that fails the part name rules or is not in the archive. */
  readonly broken: boolean;
}

export class PackageReader {
  private readonly xmlCache = new Map<string, XmlNode | undefined>();
  private readonly relsCache = new Map<string, Map<string, Relationship>>();
  private types: { defaults: Map<string, string>; overrides: Map<string, string> } | undefined;

  constructor(
    private readonly archive: ZipArchive,
    private readonly limits: ImportLimits,
    private readonly signal: AbortSignal | undefined,
  ) {}

  has(part: string): boolean {
    return this.archive.get(part) !== undefined;
  }

  /** Raw bytes of a part; undefined if absent. Read failures end the import. */
  async bytes(part: string, cap?: { maxBytes: number }): Promise<Uint8Array | undefined> {
    const entry = this.archive.get(part);
    if (entry === undefined) return undefined;
    this.checkAborted();
    const result = await this.archive.read(entry, {
      ...(this.signal === undefined ? {} : { signal: this.signal }),
      ...(cap === undefined ? {} : { cap: { maxBytes: cap.maxBytes, code: "limit/xml-size" } }),
    });
    if (!result.ok) throw new ImportFailure(withPart(result.diagnostics, part));
    return result.value;
  }

  /** Parsed XML of a part; undefined if absent. `cache` keeps the tree for later calls. */
  async xml(part: string, cache = false): Promise<XmlNode | undefined> {
    const key = partKey(part);
    if (this.xmlCache.has(key)) return this.xmlCache.get(key);
    const bytes = await this.bytes(part, { maxBytes: this.limits.maxXmlPartBytes });
    let node: XmlNode | undefined;
    if (bytes !== undefined) {
      const parsed = await parseXmlAsync(bytes, {
        limits: pickLimits(DEFAULT_XML_LIMITS, this.limits),
        part,
        ...(this.signal === undefined ? {} : { signal: this.signal }),
      });
      if (!parsed.ok) throw new ImportFailure(withPart(parsed.diagnostics, part));
      node = parsed.value;
    }
    if (cache) this.xmlCache.set(key, node);
    return node;
  }

  /** Relationships of `source` (`""` for the package) by id; empty when there is no rels part. */
  async rels(source: string): Promise<ReadonlyMap<string, Relationship>> {
    const cached = this.relsCache.get(partKey(source));
    if (cached !== undefined) return cached;
    const relsPart = relsPartName(source);
    const root = await this.xml(relsPart);
    const map = new Map<string, Relationship>();
    if (root !== undefined) {
      for (const rel of children(root, NS.relationships, "Relationship")) {
        const id = attr(rel, "Id");
        const type = attr(rel, "Type");
        const target = attr(rel, "Target");
        if (id === undefined || type === undefined || target === undefined || map.has(id)) continue;
        const external = attr(rel, "TargetMode") === "External";
        const resolved = external ? undefined : resolvePartName(source, target);
        map.set(id, {
          id,
          type,
          target: external ? target : (resolved ?? target),
          external,
          broken: !external && (resolved === undefined || !this.has(resolved)),
        });
      }
    }
    this.relsCache.set(partKey(source), map);
    return map;
  }

  /** Content type of a part from `[Content_Types].xml`; undefined when not declared. */
  async contentType(part: string): Promise<string | undefined> {
    if (this.types === undefined) {
      const defaults = new Map<string, string>();
      const overrides = new Map<string, string>();
      const root = await this.xml("[Content_Types].xml");
      for (const node of root === undefined ? [] : root.children.filter(isElement)) {
        const type = attr(node, "ContentType");
        if (type === undefined) continue;
        const extension = attr(node, "Extension");
        const name = attr(node, "PartName");
        if (is(node, NS.contentTypes, "Default") && extension !== undefined) {
          defaults.set(extension.toLowerCase(), type);
        } else if (is(node, NS.contentTypes, "Override") && name !== undefined) {
          overrides.set(partKey(name.replace(/^\//, "")), type);
        }
      }
      this.types = { defaults, overrides };
    }
    const override = this.types.overrides.get(partKey(part));
    if (override !== undefined) return override;
    const dot = part.lastIndexOf(".");
    return dot === -1 ? undefined : this.types.defaults.get(part.slice(dot + 1).toLowerCase());
  }

  checkAborted(): void {
    checkAborted(this.signal);
  }
}

/** Ends the import with `import/aborted` once `signal` is aborted. */
export function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new ImportFailure([diagnostic("import/aborted", "Import was aborted.")]);
  }
}

export function withPart(diagnostics: readonly Diagnostic[], part: string): Diagnostic[] {
  return diagnostics.map((d) => ({ ...d, data: { part, ...d.data } }));
}
