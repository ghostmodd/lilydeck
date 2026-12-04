import { el, xmlDocument, type XmlFragment } from "../internal/xml/index.ts";
import { NS } from "./ooxml.ts";

interface Relationship {
  readonly id: string;
  readonly type: string;
  readonly target: string;
  readonly external: boolean;
}

/**
 * Relationships of one part (06-export.md, "Слайд"): ids `rId1`, `rId2`, … in order of
 * first use; the same type and target always get the same id.
 */
export class Relationships {
  readonly #list: Relationship[] = [];
  readonly #ids = new Map<string, string>();

  /** Returns the id of the relationship, adding it on first use. */
  add(type: string, target: string, external = false): string {
    const key = `${type}\n${external ? "external" : "internal"}\n${target}`;
    const known = this.#ids.get(key);
    if (known !== undefined) return known;
    const id = `rId${this.#list.length + 1}`;
    this.#list.push({ id, type, target, external });
    this.#ids.set(key, id);
    return id;
  }

  /** The relationship part (`_rels/*.rels`). */
  part(): XmlFragment {
    return xmlDocument(
      el(
        "Relationships",
        { xmlns: NS.relationships },
        this.#list.map((r) =>
          el("Relationship", {
            Id: r.id,
            Type: r.type,
            Target: r.target,
            TargetMode: r.external ? "External" : undefined,
          }),
        ),
      ),
    );
  }
}
