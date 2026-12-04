/**
 * Ids of imported slides and elements (05-import.md, "Идентификаторы"): a name
 * `lilideck:<id>` restores the id if it is still free; the rest get new ids in document
 * order after the largest restored number. Slide links get their final ids here.
 */
import type { DiagnosticSink } from "../diagnostics/result.ts";
import type { Element } from "../features/index.ts";
import { OBJECT_NAME_PREFIX } from "../internal/ooxml/vocabulary.ts";
import { partKey } from "../internal/zip/index.ts";
import type { Slide } from "../schema/deck.ts";
import { ELEMENT_ID_PATTERN, SLIDE_ID_PATTERN } from "../schema/primitives.ts";
import type { ImportSession } from "./session.ts";
import type { ImportedSlide } from "./slide.ts";

/** Hands out ids with one prefix: restored ones first come first served, then new ones. */
class IdPool {
  private readonly taken = new Set<string>();
  private next = 1;

  constructor(
    private readonly prefix: "s" | "e",
    private readonly pattern: RegExp,
  ) {}

  /** Restored ids for `names`, in order; undefined where the name gives no free id. */
  restore(names: readonly (string | undefined)[]): (string | undefined)[] {
    const restored = names.map((name) => {
      const id =
        name?.startsWith(OBJECT_NAME_PREFIX) === true
          ? name.slice(OBJECT_NAME_PREFIX.length)
          : undefined;
      if (id === undefined || !this.pattern.test(id) || this.taken.has(id)) return undefined;
      this.taken.add(id);
      return id;
    });
    for (const id of this.taken) this.next = Math.max(this.next, Number(id.slice(1)) + 1);
    return restored;
  }

  fresh(): string {
    while (this.taken.has(`${this.prefix}${this.next}`)) this.next += 1;
    const id = `${this.prefix}${this.next}`;
    this.taken.add(id);
    this.next += 1;
    return id;
  }
}

export function assignIds(
  imported: readonly ImportedSlide[],
  session: ImportSession,
  sink: DiagnosticSink,
): Slide[] {
  const slidePool = new IdPool("s", SLIDE_ID_PATTERN);
  const elementPool = new IdPool("e", ELEMENT_ID_PATTERN);
  const slideIds = slidePool
    .restore(imported.map((s) => s.name))
    .map((id) => id ?? slidePool.fresh());
  const elementIds = elementPool
    .restore(imported.flatMap((s) => s.elementNames))
    .map((id) => id ?? elementPool.fresh());

  const byPart = new Map(imported.map((s, i) => [partKey(s.part), slideIds[i] as string]));
  const dangling = new Set<object>();
  for (const pending of session.pendingLinks) {
    const id = byPart.get(partKey(pending.targetPart));
    if (id === undefined) dangling.add(pending.link);
    else pending.link.slide = id;
  }

  let next = 0;
  const slides = imported.map((source, s): Slide => {
    const elements = source.elements.map(
      (element) => ({ ...element, id: elementIds[next++] }) as Element,
    );
    const slide: Slide = { id: slideIds[s] as string, background: source.background, elements };
    if (source.notes !== undefined) slide.notes = source.notes;
    return slide;
  });
  if (dangling.size > 0) {
    removeLinks(slides, dangling, () =>
      sink.add("import/link-dropped", "Link to a slide that was not imported dropped."),
    );
  }
  return slides;
}

/** Deletes every `link` property whose value is one of `dangling`, wherever it is nested. */
function removeLinks(value: unknown, dangling: ReadonlySet<object>, report: () => void): void {
  if (Array.isArray(value)) {
    for (const item of value) removeLinks(item, dangling, report);
  } else if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const link = record["link"];
    if (typeof link === "object" && link !== null && dangling.has(link)) {
      delete record["link"];
      report();
    }
    for (const item of Object.values(record)) removeLinks(item, dangling, report);
  }
}
