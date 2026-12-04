import type { NewElement } from "../../features/index.ts";
import type { Background } from "../../schema/common.ts";
import type { ThemeResolver } from "../slots/contract.ts";
import { FONT_REFS, mapRefs } from "./refs.ts";
import {
  DecorElementSchema,
  LayoutBackgroundSchema,
  type DecorElement,
  type Layout,
  type Template,
} from "./schema.ts";

/**
 * Resolver of a validated template (03-template.md, "Разрешение ссылок"). Every
 * reference exists, so lookups do not fail; an unknown one is returned unchanged and
 * then fails the deck validation.
 */
export function themeResolver(template: Template): ThemeResolver {
  const { colors, fonts } = template.theme;
  return {
    color: (ref) => {
      const name = ref.slice(1);
      return ref.startsWith("$") && Object.hasOwn(colors, name) ? (colors[name] ?? ref) : ref;
    },
    font: (ref) =>
      Object.hasOwn(FONT_REFS, ref) ? fonts[FONT_REFS[ref as keyof typeof FONT_REFS]] : ref,
  };
}

/** A decor element with every reference replaced: a canonical element without `id`. */
export function resolveDecor(decor: DecorElement, theme: ThemeResolver): NewElement {
  return mapRefs(DecorElementSchema, decor, (kind, value) =>
    kind === "color" ? theme.color(value) : theme.font(value),
  ) as NewElement;
}

export function resolveBackground(layout: Layout, theme: ThemeResolver): Background {
  return mapRefs(LayoutBackgroundSchema, layout.background, (_kind, value) =>
    theme.color(value),
  ) as Background;
}
