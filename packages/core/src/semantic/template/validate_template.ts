import { appendPointer, pointer } from "../../diagnostics/pointer.ts";
import { createSink, type DiagnosticSink } from "../../diagnostics/result.ts";
import type { Result } from "../../diagnostics/types.ts";
import { checkElement, type Element } from "../../features/index.ts";
import type { Deck, Slide } from "../../schema/deck.ts";
import { issuesToDiagnostics } from "../../schema/issues.ts";
import { FORMAT_VERSION, VERSION_PATTERN } from "../../schema/version.ts";
import { isRecord } from "../../schema/walk.ts";
import { checkSlot } from "../slots/index.ts";
import { FONT_REFS, mapRefs } from "./refs.ts";
import { resolveDecor, themeResolver } from "./resolve.ts";
import { TemplateSchema, type Template } from "./schema.ts";

/**
 * Checks a template (03-template.md, "Правила валидации"). Structure, limits and
 * characters are Zod rules (`schema/*` codes as for a deck); the rules below are
 * `schema/template-invalid`, except the canonical element rules of decor, which keep
 * their own codes. On success the value is the input as it came. Never throws on input.
 */
export function validateTemplate(input: unknown): Result<Template> {
  const sink = createSink();
  if (isRecord(input)) {
    const version = input.version;
    if (
      typeof version === "string" &&
      VERSION_PATTERN.test(version) &&
      version !== FORMAT_VERSION
    ) {
      sink.add(
        "schema/unsupported-version",
        `Template version ${version} is not supported; expected ${FORMAT_VERSION}.`,
        { path: pointer("version"), data: { version, supported: FORMAT_VERSION } },
      );
      return sink.result(input as Template);
    }
  }
  const parsed = TemplateSchema.safeParse(input);
  if (!parsed.success) {
    sink.pushAll(issuesToDiagnostics(parsed.error.issues, input));
    return sink.result(input as Template);
  }
  const template = input as Template;
  checkReferences(template, sink);
  checkNames(template, sink);
  checkLayouts(template, sink);
  return sink.result(template);
}

function invalid(
  sink: DiagnosticSink,
  message: string,
  path: string,
  data?: Record<string, unknown>,
) {
  sink.add("schema/template-invalid", message, data === undefined ? { path } : { path, data });
}

/** Every `$name` color exists; `$heading` and `$body` are the only font references. */
function checkReferences(template: Template, sink: DiagnosticSink): void {
  if (!Object.hasOwn(template.theme.colors, "link")) {
    invalid(sink, 'The theme must define the color "link".', pointer("theme", "colors"));
  }
  mapRefs(TemplateSchema, template, (kind, value, path) => {
    if (!value.startsWith("$")) return value;
    if (kind === "color" && !Object.hasOwn(template.theme.colors, value.slice(1))) {
      invalid(sink, `Unknown theme color ${value}.`, path, { ref: value });
    }
    if (kind === "font" && !Object.hasOwn(FONT_REFS, value)) {
      invalid(sink, `Unknown font reference ${value}; use $heading or $body.`, path, {
        ref: value,
      });
    }
    return value;
  });
}

/** Layout names are unique in the template, slot names in their layout. */
function checkNames(template: Template, sink: DiagnosticSink): void {
  const layouts = new Set<string>();
  template.layouts.forEach((layout, l) => {
    if (layouts.has(layout.name)) {
      invalid(sink, `Duplicate layout name "${layout.name}".`, pointer("layouts", l, "name"));
    }
    layouts.add(layout.name);
    const slots = new Set<string>();
    layout.slots.forEach((slot, s) => {
      if (slots.has(slot.name)) {
        invalid(
          sink,
          `Duplicate slot name "${slot.name}".`,
          pointer("layouts", l, "slots", s, "name"),
        );
      }
      slots.add(slot.name);
    });
  });
}

function checkLayouts(template: Template, sink: DiagnosticSink): void {
  const { w, h } = template.size;
  const theme = themeResolver(template);
  template.layouts.forEach((layout, l) => {
    let titles = 0;
    layout.slots.forEach((slot, s) => {
      const path = pointer("layouts", l, "slots", s);
      if (slot.x < 0 || slot.y < 0 || slot.x + slot.w > w || slot.y + slot.h > h) {
        invalid(sink, "The slot frame must lie inside the slide.", path, { slot: slot.name });
      }
      if (slot.kind === "text" && slot.role === "title") {
        titles += 1;
        if (titles > 1) {
          invalid(sink, "A layout has at most one title slot.", appendPointer(path, "role"));
        }
      }
      sink.pushAll(checkSlot(slot, { path }));
    });
    // Decor follows the canonical rules of its element type.
    layout.decor.forEach((decor, d) => {
      const element = { ...resolveDecor(decor, theme), id: "e1" } as Element;
      const slide: Slide = { id: "s1", background: { color: "#FFFFFF" }, elements: [element] };
      const deck: Deck = {
        version: FORMAT_VERSION,
        size: template.size,
        assets: {},
        slides: [slide],
      };
      const path = pointer("layouts", l, "decor", d);
      sink.pushAll(checkElement(element, { deck, slide, slideIndex: 0, elementIndex: 0, path }));
    });
  });
}
