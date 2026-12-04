import { appendPointer, pointer } from "./diagnostics/pointer.ts";
import { createSink, type DiagnosticSink } from "./diagnostics/result.ts";
import type { Result } from "./diagnostics/types.ts";
import { checkElement, type Element } from "./features/index.ts";
import { DeckSchema, type Deck } from "./schema/deck.ts";
import { issuesToDiagnostics } from "./schema/issues.ts";
import { VERSION_PATTERN, FORMAT_VERSION } from "./schema/version.ts";
import { collectReferences, isRecord } from "./schema/walk.ts";

/**
 * Checks the structure and every constraint of 01-canonical.md and the feature files.
 * On success the value is the input as it came, not normalized. Never throws on input.
 *
 * Order: version gate, then structure (Zod). Cross-field rules run only on a
 * structurally valid deck, because they need typed values.
 */
export function validate(input: unknown): Result<Deck> {
  const sink = createSink();
  if (!checkVersion(input, sink)) return sink.result(input as Deck);

  const parsed = DeckSchema.safeParse(input);
  if (!parsed.success) {
    sink.pushAll(issuesToDiagnostics(parsed.error.issues, input));
    return sink.result(input as Deck);
  }
  const deck = input as Deck;
  checkIds(deck, sink);
  checkReferences(deck, sink);
  checkSlides(deck, sink);
  return sink.result(deck);
}

/**
 * A well-formed version other than ours is `schema/unsupported-version` and stops
 * validation: the reader does not guess the meaning of unknown fields. Before 1.0 only
 * the exact version is readable (09-extensibility.md).
 */
function checkVersion(input: unknown, sink: DiagnosticSink): boolean {
  if (!isRecord(input)) return true;
  const version = input.version;
  if (typeof version !== "string" || !VERSION_PATTERN.test(version) || version === FORMAT_VERSION) {
    return true;
  }
  sink.add(
    "schema/unsupported-version",
    `Format version ${version} is not supported; expected ${FORMAT_VERSION}.`,
    {
      path: pointer("version"),
      data: { version, supported: FORMAT_VERSION },
    },
  );
  return false;
}

function checkIds(deck: Deck, sink: DiagnosticSink): void {
  const slideIds = new Set<string>();
  const elementIds = new Set<string>();
  deck.slides.forEach((slide, s) => {
    if (slideIds.has(slide.id)) {
      sink.add("schema/duplicate-id", `Duplicate slide id ${slide.id}.`, {
        path: pointer("slides", s, "id"),
        data: { id: slide.id },
      });
    }
    slideIds.add(slide.id);
    slide.elements.forEach((element, e) => {
      if (elementIds.has(element.id)) {
        sink.add("schema/duplicate-id", `Duplicate element id ${element.id}.`, {
          path: pointer("slides", s, "elements", e, "id"),
          data: { id: element.id },
        });
      }
      elementIds.add(element.id);
    });
  });
}

/** Slide links must resolve; asset references must be in the manifest; unused entries warn. */
function checkReferences(deck: Deck, sink: DiagnosticSink): void {
  const slideIds = new Set(deck.slides.map((s) => s.id));
  const used = new Set<string>();
  for (const ref of collectReferences(DeckSchema, deck)) {
    if (ref.kind === "slide" && !slideIds.has(ref.id)) {
      sink.add("schema/dangling-link", `Link to missing slide ${ref.id}.`, {
        path: ref.path,
        data: { slide: ref.id },
      });
    }
    if (ref.kind === "asset") {
      used.add(ref.id);
      if (!Object.hasOwn(deck.assets, ref.id)) {
        sink.add("schema/unknown-asset", `Asset ${ref.id} is not in the manifest.`, {
          path: ref.path,
          data: { asset: ref.id },
        });
      }
    }
  }
  for (const id of Object.keys(deck.assets)) {
    if (!used.has(id)) {
      sink.add("schema/orphan-asset", `Manifest entry ${id} is not referenced.`, {
        path: pointer("assets", id),
        data: { asset: id },
      });
    }
  }
}

function checkSlides(deck: Deck, sink: DiagnosticSink): void {
  deck.slides.forEach((slide, slideIndex) => {
    const slots = new Set<string>();
    slide.elements.forEach((element, elementIndex) => {
      const path = pointer("slides", slideIndex, "elements", elementIndex);
      if (element.slot !== undefined) {
        if (slots.has(element.slot)) {
          sink.add("schema/duplicate-slot", `Slot "${element.slot}" is used twice on the slide.`, {
            path: appendPointer(path, "slot"),
            data: { slot: element.slot },
          });
        }
        slots.add(element.slot);
      }
      if (isOffSlide(element, deck.size)) {
        sink.add("schema/element-off-slide", "Element lies entirely outside the slide.", { path });
      }
      sink.pushAll(checkElement(element, { deck, slide, slideIndex, elementIndex, path }));
    });
  });
}

/**
 * True when the element's bounding box (after rotation about its center) has no
 * area in common with the slide.
 */
export function isOffSlide(element: Element, size: Deck["size"]): boolean {
  const rotation = "rotation" in element ? (element.rotation ?? 0) : 0;
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const boxW = element.w * cos + element.h * sin;
  const boxH = element.w * sin + element.h * cos;
  const cx = element.x + element.w / 2;
  const cy = element.y + element.h / 2;
  const left = cx - boxW / 2;
  const top = cy - boxH / 2;
  return left >= size.w || top >= size.h || left + boxW <= 0 || top + boxH <= 0;
}
