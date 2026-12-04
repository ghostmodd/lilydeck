/**
 * Slide and notes slide parts (06-export.md, "Слайд"): background, shape tree in
 * `elements` order through the exporter registry, master color mapping.
 */
import type { Element } from "../features/index.ts";
import { el, text, xmlDocument } from "../internal/xml/index.ts";
import type { Slide } from "../schema/deck.ts";
import type { FeatureExporter } from "./contract.ts";
import { objectName, solidFill } from "./drawingml.ts";
import {
  CONTENT_TYPE,
  PART,
  PRESENTATION_NAMESPACES,
  RELATIONSHIP_TYPE,
  relativeTarget,
  relsPartName,
} from "./ooxml.ts";
import { EXPORTERS } from "./registry.ts";
import { Relationships } from "./relationships.ts";
import { NOTES_PLACEHOLDERS, placeholderShape, shapeTree } from "./skeleton.ts";
import { SlideContext, type SlidePackage } from "./slide_context.ts";

const masterColorMapping = () => el("p:clrMapOvr", {}, [el("a:masterClrMapping")]);

/**
 * Writes `ppt/slides/slide<number>.xml`, its relationships and, when the slide has
 * notes, its notes slide. Returns the number of body placeholders used on the slide.
 */
export function writeSlide(slide: Slide, number: number, target: SlidePackage): number {
  const partName = PART.slide(number);
  const context = new SlideContext(target, partName);
  context.relate(RELATIONSHIP_TYPE.slideLayout, PART.layout);
  if (slide.notes !== undefined) {
    const notesPart = PART.notesSlide(number);
    context.relate(RELATIONSHIP_TYPE.notesSlide, notesPart);
    writeNotesSlide(slide.notes, notesPart, partName, target);
  }

  const background =
    "color" in slide.background
      ? solidFill(slide.background.color, 1, context.units)
      : el("a:blipFill", { dpi: 0, rotWithShape: 1 }, [
          el("a:blip", { "r:embed": context.media(slide.background.image) }),
          el("a:srcRect"),
          el("a:stretch", {}, [el("a:fillRect")]),
        ]);
  const shapes = slide.elements.map((element) => exporterOf(element).write(element, context));

  const xml = el("p:sld", { ...PRESENTATION_NAMESPACES }, [
    el("p:cSld", { name: objectName(slide.id) }, [
      el("p:bg", {}, [el("p:bgPr", {}, [background, el("a:effectLst")])]),
      shapeTree(shapes),
    ]),
    masterColorMapping(),
  ]);
  target.parts.addXml(partName, xmlDocument(xml), CONTENT_TYPE.slide);
  target.parts.addXml(relsPartName(partName), context.relationships.part());
  return context.bodyPlaceholders;
}

function exporterOf(element: Element): FeatureExporter<Element> {
  const exporter = EXPORTERS[element.type] as FeatureExporter<Element> | undefined;
  if (exporter === undefined) throw new Error(`exportPptx: no exporter for ${element.type}`);
  return exporter;
}

/** Notes slide: the slide image placeholder and the notes text, one paragraph per line. */
function writeNotesSlide(
  notes: string,
  partName: string,
  slidePart: string,
  target: SlidePackage,
): void {
  const relationships = new Relationships();
  relationships.add(RELATIONSHIP_TYPE.notesMaster, relativeTarget(partName, PART.notesMaster));
  relationships.add(RELATIONSHIP_TYPE.slide, relativeTarget(partName, slidePart));
  const paragraphs = notes
    .split("\n")
    .map((line) => el("a:p", {}, [line !== "" && el("a:r", {}, [el("a:t", {}, [text(line)])])]));
  const xml = el("p:notes", { ...PRESENTATION_NAMESPACES }, [
    el("p:cSld", {}, [
      shapeTree([
        placeholderShape(NOTES_PLACEHOLDERS.slideImage),
        placeholderShape(NOTES_PLACEHOLDERS.body, paragraphs),
      ]),
    ]),
    masterColorMapping(),
  ]);
  target.parts.addXml(partName, xmlDocument(xml), CONTENT_TYPE.notesSlide);
  target.parts.addXml(relsPartName(partName), relationships.part());
}
