import type { DiagnosticSink } from "../diagnostics/result.ts";
import * as units from "../internal/units.ts";
import { xmlDocument, type XmlFragment } from "../internal/xml/index.ts";
import { UrlSchema } from "../schema/primitives.ts";
import type { ExportContext, PlaceholderRef } from "./contract.ts";
import { PART, RELATIONSHIP_TYPE, relativeTarget } from "./ooxml.ts";
import type { PackageWriter } from "./package_writer.ts";
import { Relationships } from "./relationships.ts";

/** What a slide needs from the package being written. */
export interface SlidePackage {
  readonly parts: PackageWriter;
  /** Slide number (1-based) by slide id. */
  readonly slideNumbers: ReadonlyMap<string, number>;
  /** Media part name by asset id; one part per manifest asset. */
  readonly mediaParts: ReadonlyMap<string, string>;
  /** Relationships of additional parts by source part name (`ExportContext.relatePart`). */
  readonly partRelationships: Map<string, Relationships>;
  /** Last number issued per additional part kind (`ExportContext.nextPartNumber`). */
  readonly partNumbers: Map<string, number>;
  readonly diagnostics: DiagnosticSink;
}

/** First `p:cNvPr/@id` of an element; 1 is the shape tree root (06-export.md, "Слайд"). */
const FIRST_SHAPE_ID = 2;

/**
 * `ExportContext` of one slide part. Owns the slide's relationships and its shape and
 * placeholder counters; package-wide state (media, extra parts) lives in `SlidePackage`.
 */
export class SlideContext implements ExportContext {
  readonly units = units;
  readonly relationships = new Relationships();
  readonly #package: SlidePackage;
  readonly #partName: string;
  #nextShapeId = FIRST_SHAPE_ID;
  #bodyPlaceholders = 0;

  constructor(slidePackage: SlidePackage, partName: string) {
    this.#package = slidePackage;
    this.#partName = partName;
  }

  get diagnostics(): DiagnosticSink {
    return this.#package.diagnostics;
  }

  /** Number of `body` placeholders issued so far (the `K` of the layout is the maximum). */
  get bodyPlaceholders(): number {
    return this.#bodyPlaceholders;
  }

  /** Relationship from this slide to another part of the package. */
  relate(type: string, partName: string): string {
    return this.relationships.add(type, relativeTarget(this.#partName, partName));
  }

  nextShapeId(): number {
    return this.#nextShapeId++;
  }

  hyperlink(url: string): string {
    // 06-export.md: the address is written only after the scheme and length are checked again.
    if (!UrlSchema.safeParse(url).success)
      throw new Error("exportPptx: hyperlink did not pass the URL check");
    return this.relationships.add(RELATIONSHIP_TYPE.hyperlink, url, true);
  }

  slideLink(slideId: string): string {
    const number = this.#package.slideNumbers.get(slideId);
    if (number === undefined) throw new Error(`exportPptx: unknown slide ${slideId}`);
    return this.relate(RELATIONSHIP_TYPE.slide, PART.slide(number));
  }

  media(assetId: string): string {
    const part = this.#package.mediaParts.get(assetId);
    if (part === undefined) throw new Error(`exportPptx: asset ${assetId} is not in the manifest`);
    return this.relate(RELATIONSHIP_TYPE.image, part);
  }

  addPart(part: {
    name: string;
    contentType: string;
    relationshipType: string;
    content: XmlFragment;
  }): string {
    this.#package.parts.addXml(part.name, xmlDocument(part.content), part.contentType);
    return this.relate(part.relationshipType, part.name);
  }

  addBinaryPart(part: { name: string; contentType: string; data: Uint8Array }): void {
    this.#package.parts.addBinary(part.name, part.data, part.contentType);
  }

  relatePart(source: string, type: string, target: string): string {
    let relationships = this.#package.partRelationships.get(source);
    if (relationships === undefined) {
      relationships = new Relationships();
      this.#package.partRelationships.set(source, relationships);
    }
    return relationships.add(type, relativeTarget(source, target));
  }

  nextPartNumber(kind: string): number {
    const next = (this.#package.partNumbers.get(kind) ?? 0) + 1;
    this.#package.partNumbers.set(kind, next);
    return next;
  }

  placeholder(role: "title" | "body"): PlaceholderRef {
    if (role === "title") return { type: "title", idx: 0 };
    this.#bodyPlaceholders += 1;
    return { type: "body", idx: this.#bodyPlaceholders };
  }
}
