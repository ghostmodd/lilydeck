import { describe, expect, it } from "vitest";
import { createDeck } from "../../create_deck.ts";
import type { Diagnostic } from "../../diagnostics/types.ts";
import { apply } from "../apply.ts";
import type { TextSlot } from "../slots/text.ts";
import { defaultTemplate } from "./default_template.ts";
import type { Template } from "./schema.ts";
import { validateTemplate } from "./validate_template.ts";

type Mutable = Template & Record<string, unknown>;
const template = () => structuredClone(defaultTemplate) as Mutable;
const codes = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.map((d) => `${d.code} ${d.path ?? ""}`);
const check = (t: unknown) => codes(validateTemplate(t).diagnostics);
const layout = (t: Template, name: string) => t.layouts.find((l) => l.name === name)!;
const textSlot = (t: Template, layoutName: string, slot: string) =>
  layout(t, layoutName).slots.find((s) => s.name === slot) as TextSlot;
const indexOf = (t: Template, name: string) => t.layouts.findIndex((l) => l.name === name);

describe("03: validateTemplate", () => {
  it("03: validateTemplate(defaultTemplate) succeeds without diagnostics", () => {
    expect(validateTemplate(defaultTemplate)).toEqual({
      ok: true,
      value: defaultTemplate,
      diagnostics: [],
    });
  });

  it("03: an unknown field is an error", () => {
    const t = template();
    Object.assign(t.layouts[0]!.slots[0]!, { colour: "#000000" });
    expect(check(t)).toEqual(["schema/unknown-field /layouts/0/slots/0/colour"]);
  });

  it("03: layout names are unique in the template", () => {
    const t = template();
    t.layouts[1]!.name = t.layouts[0]!.name;
    expect(check(t)).toEqual(["schema/template-invalid /layouts/1/name"]);
  });

  it("03: slot names are unique in the layout", () => {
    const t = template();
    const i = indexOf(t, "two-columns");
    t.layouts[i]!.slots[2]!.name = "left";
    expect(check(t)).toEqual([`schema/template-invalid /layouts/${i}/slots/2/name`]);
  });

  it("03: names follow the label format", () => {
    const t = template();
    t.layouts[0]!.name = "has space";
    t.layouts[0]!.slots[0]!.name = "";
    expect(check(t)).toEqual([
      "schema/invalid-value /layouts/0/name",
      "schema/invalid-value /layouts/0/slots/0/name",
    ]);
  });

  it("03: every $name color reference points to a theme color", () => {
    const t = template();
    textSlot(t, "title", "title").style.color = "$missing";
    expect(check(t)).toEqual(["schema/template-invalid /layouts/0/slots/0/style/color"]);
  });

  it("03: color references in decor and backgrounds are checked too", () => {
    const t = template();
    t.layouts[0]!.background = { color: "$nope" };
    Object.assign(t.layouts[0]!.decor[0]!, { fill: { color: "$nope" } });
    expect(check(t)).toEqual([
      "schema/template-invalid /layouts/0/background/color",
      "schema/template-invalid /layouts/0/decor/0/fill/color",
    ]);
  });

  it("03: $heading and $body are the only font references", () => {
    const t = template();
    textSlot(t, "title", "title").style.font = "$title";
    expect(check(t)).toEqual(["schema/template-invalid /layouts/0/slots/0/style/font"]);
  });

  it("03: the theme has the color link", () => {
    const t = template();
    delete t.theme.colors.link;
    // Every slot without linkColor refers to $link, so those references fail as well.
    expect(check(t)).toContain("schema/template-invalid /theme/colors");
  });

  it("03: each slot frame lies inside the slide", () => {
    const t = template();
    textSlot(t, "title", "title").x = 200;
    textSlot(t, "title", "subtitle").y = -1;
    expect(check(t)).toEqual([
      "schema/template-invalid /layouts/0/slots/0",
      "schema/template-invalid /layouts/0/slots/1",
    ]);
  });

  it("03: a layout has at most one title slot", () => {
    const t = template();
    textSlot(t, "title", "subtitle").role = "title";
    expect(check(t)).toEqual(["schema/template-invalid /layouts/0/slots/1/role"]);
  });

  it("03: fit.minSize does not exceed style.size", () => {
    const t = template();
    textSlot(t, "title", "title").fit = { minSize: 45 };
    expect(check(t)).toEqual(["schema/template-invalid /layouts/0/slots/0/fit/minSize"]);
  });

  it("03: at most 100 layouts", () => {
    const t = template();
    t.layouts = Array.from({ length: 101 }, (_, i) => ({ ...t.layouts[6]!, name: `l${i}` }));
    expect(check(t)).toEqual(["schema/invalid-value /layouts"]);
  });

  it("03: at most 50 slots in a layout", () => {
    const t = template();
    const slot = textSlot(t, "quote", "author");
    t.layouts[6]!.slots = Array.from({ length: 51 }, (_, i) => ({ ...slot, name: `s${i}` }));
    expect(check(t)).toEqual(["schema/invalid-value /layouts/6/slots"]);
  });

  it("03: at most 200 decor elements in a layout", () => {
    const t = template();
    t.layouts[0]!.decor = Array.from({ length: 201 }, () => t.layouts[0]!.decor[0]!);
    expect(check(t)).toEqual(["schema/invalid-value /layouts/0/decor"]);
  });

  it("03: at most 64 theme colors, named like layouts", () => {
    const t = template();
    for (let i = 0; i < 60; i++) t.theme.colors[`extra${i}`] = "#000000";
    expect(check(t)).toEqual(["schema/invalid-value /theme/colors"]);
    const named = template();
    named.theme.colors["bad name"] = "#000000";
    expect(check(named)).toEqual(["schema/invalid-value /theme/colors/bad name"]);
  });

  it("03: description is at most 1000 characters and strings follow the character rules", () => {
    const t = template();
    t.layouts[0]!.description = "x".repeat(1001);
    t.layouts[1]!.slots[0]!.description = "bell\u0007";
    expect(check(t)).toEqual([
      "schema/invalid-value /layouts/0/description",
      "schema/invalid-value /layouts/1/slots/0/description",
    ]);
  });

  it("03: decor follows the canonical rules of its element type", () => {
    const t = template();
    Object.assign(t.layouts[0]!.decor[0]!, { w: 0 });
    expect(check(t)).toEqual(["schema/geometry-constraint /layouts/0/decor/0/w"]);
    const withId = template();
    Object.assign(withId.layouts[0]!.decor[0]!, { id: "e1", role: "title" });
    expect(check(withId)).toEqual([
      "schema/unknown-field /layouts/0/decor/0/id",
      "schema/unknown-field /layouts/0/decor/0/role",
    ]);
  });

  it("03: a template of another format version is rejected", () => {
    const t = template();
    Object.assign(t, { version: "1.0" });
    expect(check(t)).toEqual(["schema/unsupported-version /version"]);
  });

  it("03: input that is not a template does not throw", () => {
    for (const input of [null, 1, "x", [], {}, { layouts: "no" }]) {
      expect(validateTemplate(input).ok).toBe(false);
    }
  });
});

/** WCAG 2 relative luminance and contrast ratio. */
function luminance(color: string): number {
  const channel = (i: number) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("03: quality of the built-in template", () => {
  const t = defaultTemplate;
  const color = (ref: string) => (ref.startsWith("$") ? t.theme.colors[ref.slice(1)]! : ref);
  const textSlots = t.layouts.flatMap((l) =>
    l.slots.filter((s): s is TextSlot => s.kind === "text").map((slot) => ({ layout: l, slot })),
  );

  it("03: the built-in template is named default, 960×540, with the seven layouts of 0.1", () => {
    expect(t.name).toBe("default");
    expect(t.size).toEqual({ w: 960, h: 540 });
    expect(t.layouts.map((l) => l.name)).toEqual([
      "title",
      "section",
      "title-content",
      "two-columns",
      "image-text",
      "quote",
      "blank",
    ]);
    expect(Object.isFrozen(t.layouts[0])).toBe(true);
  });

  it("03: text and link colors contrast at least 4.5:1 with the background they lie on", () => {
    for (const { layout, slot } of textSlots) {
      const backgrounds = [color((layout.background as { color: string }).color)];
      // Decor under the slot counts as background too.
      for (const decor of layout.decor) {
        const overlaps =
          decor.x < slot.x + slot.w &&
          slot.x < decor.x + decor.w &&
          decor.y < slot.y + slot.h &&
          slot.y < decor.y + decor.h;
        if (overlaps && "fill" in decor && decor.fill !== undefined) {
          backgrounds.push(color(decor.fill.color));
        }
      }
      for (const background of backgrounds) {
        for (const fg of [slot.style.color, slot.style.linkColor ?? "$link"]) {
          expect(
            contrast(color(fg), background),
            `${layout.name}/${slot.name}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("03: no slot comes closer than 40 to the slide edge", () => {
    for (const l of t.layouts) {
      for (const s of l.slots) {
        expect(s.x, `${l.name}/${s.name}`).toBeGreaterThanOrEqual(40);
        expect(s.y, `${l.name}/${s.name}`).toBeGreaterThanOrEqual(40);
        expect(t.size.w - (s.x + s.w), `${l.name}/${s.name}`).toBeGreaterThanOrEqual(40);
        expect(t.size.h - (s.y + s.h), `${l.name}/${s.name}`).toBeGreaterThanOrEqual(40);
      }
    }
  });

  it("03: body text is at least 18 nominal and at least 14 after shrinking", () => {
    const bodies = textSlots.filter(({ slot }) => slot.role === "body");
    expect(bodies.length).toBeGreaterThan(0);
    for (const { slot } of bodies) {
      expect(slot.style.size).toBeGreaterThanOrEqual(18);
      expect(slot.fit?.minSize ?? slot.style.size).toBeGreaterThanOrEqual(14);
    }
  });

  it("03: each text slot description names its capacity", () => {
    for (const { layout, slot } of textSlots) {
      expect(slot.description, `${layout.name}/${slot.name}`).toMatch(/up to \d+ characters/);
    }
  });

  it("03: each layout description says in one or two sentences what it is for", () => {
    for (const l of t.layouts) {
      const sentences = l.description.split(/(?<=\.)\s+/).filter((s) => s.trim() !== "");
      expect(sentences.length, l.name).toBeGreaterThanOrEqual(1);
      expect(sentences.length, l.name).toBeLessThanOrEqual(2);
      expect(l.description.endsWith("."), l.name).toBe(true);
    }
  });

  it("03: a deck made with the built-in template contains no $name reference", () => {
    const ops = t.layouts
      .filter((l) => l.slots.every((s) => s.kind === "text"))
      .map((l) => ({
        op: "addSlide" as const,
        layout: l.name,
        slots: Object.fromEntries(l.slots.map((s) => [s.name, "Text [link](https://e.com)"])),
      }));
    const result = apply(createDeck(), ops, { template: t });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result.ok && result.value.deck)).not.toMatch(/"\$/);
  });
});
