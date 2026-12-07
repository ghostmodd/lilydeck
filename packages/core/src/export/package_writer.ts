import { el, xmlDocument, type XmlFragment } from "../internal/xml/index.ts";
import { orderEntries, writeZip, type ZipWriteEntry } from "../internal/zip/index.ts";
import { CONTENT_TYPE, NS, PART } from "./ooxml.ts";

interface PackagePart extends ZipWriteEntry {
  /** Override content type; `undefined` for parts typed by a `Default` (rels, media). */
  readonly contentType: string | undefined;
}

const utf8 = new TextEncoder();

/** First entries of every pptx archive (06-export.md, "Воспроизводимость"). */
const LEADING_PARTS = [PART.contentTypes, PART.rootRels] as const;

/**
 * Collects the parts of one package and writes the archive: `[Content_Types].xml`
 * derived from the parts, entries in spec order, XML deflated, media stored.
 */
export class PackageWriter {
  readonly #parts = new Map<string, PackagePart>();
  readonly #defaults = new Map<string, string>([
    ["rels", CONTENT_TYPE.relationships],
    ["xml", CONTENT_TYPE.xml],
  ]);

  has(name: string): boolean {
    return this.#parts.has(name);
  }

  /** Adds an XML part; `xml` is a complete document (`xmlDocument`). Throws on a duplicate name. */
  addXml(name: string, xml: XmlFragment, contentType?: string): void {
    this.#add({ name, data: utf8.encode(xml), compress: true, contentType });
  }

  /** Adds a media part, stored without compression; its extension gets a `Default` content type. */
  addMedia(name: string, bytes: Uint8Array, contentType: string): void {
    const extension = name.slice(name.lastIndexOf(".") + 1);
    this.#defaults.set(extension, contentType);
    this.#add({ name, data: bytes, compress: false, contentType: undefined });
  }

  /** Adds an already compressed binary part (an embedded package) with an override content type. */
  addBinary(name: string, bytes: Uint8Array, contentType: string): void {
    this.#add({ name, data: bytes, compress: false, contentType });
  }

  /** The archive bytes. Deterministic for equal parts. */
  toZip(): Uint8Array {
    const parts = orderEntries([...this.#parts.values()]);
    const types = el("Types", { xmlns: NS.contentTypes }, [
      ...[...this.#defaults]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([extension, type]) => el("Default", { Extension: extension, ContentType: type })),
      ...parts.flatMap((part) =>
        part.contentType === undefined
          ? []
          : [el("Override", { PartName: `/${part.name}`, ContentType: part.contentType })],
      ),
    ]);
    const contentTypes: ZipWriteEntry = {
      name: PART.contentTypes,
      data: utf8.encode(xmlDocument(types)),
      compress: true,
    };
    const entries = orderEntries([contentTypes, ...parts], LEADING_PARTS).map(
      ({ name, data, compress }) => ({ name, data, compress }),
    );
    return writeZip(entries);
  }

  #add(part: PackagePart): void {
    if (this.#parts.has(part.name)) throw new Error(`exportPptx: duplicate part ${part.name}`);
    this.#parts.set(part.name, part);
  }
}
