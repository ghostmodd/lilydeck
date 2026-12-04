import { DEFAULT_SLIDE_SIZE } from "../../schema/limits.ts";
import { FORMAT_VERSION } from "../../schema/version.ts";
import type { TextSlot } from "../slots/text.ts";
import type { Layout, Template } from "./schema.ts";

/**
 * The built-in template (03-template.md, "Встроенный шаблон"): neutral 16:9, 960×540,
 * Arial. Release 0.1 has seven layouts; `title-table` and `title-chart` come with the
 * table and chart slot kinds (roadmap.md, stages 6–7).
 *
 * Numbers follow the spec table (a starting point, S15). The capacities named in the
 * slot descriptions are checked by tests: text of that size gives neither `text/shrunk`
 * nor `text/overflow`.
 */

const SLIDE = DEFAULT_SLIDE_SIZE;

const BODY_STYLE = {
  font: "$body",
  size: 20,
  color: "$text",
  lineSpacing: 1.15,
  spaceAfter: 6,
} as const;

/** The shared title slot ("шапка"). */
const header: TextSlot = {
  kind: "text",
  name: "title",
  x: 48,
  y: 40,
  w: 864,
  h: 64,
  description: "Slide title, one line: up to 45 characters.",
  required: true,
  role: "title",
  style: { font: "$heading", size: 30, color: "$text", bold: true, valign: "middle" },
  fit: { minSize: 22 },
};

function body(
  name: string,
  frame: { x: number; w: number },
  description: string,
  required: boolean,
): TextSlot {
  return {
    kind: "text",
    name,
    x: frame.x,
    y: 124,
    w: frame.w,
    h: 368,
    description,
    ...(required ? { required: true } : {}),
    role: "body",
    style: { ...BODY_STYLE },
    fit: { minSize: 14 },
  };
}

const accentBar = {
  type: "shape",
  geometry: "rect",
  x: 0,
  y: 0,
  w: 16,
  h: SLIDE.h,
  fill: { color: "$accent1" },
} as const;

const background = { color: "$background" } as const;

const layouts: Layout[] = [
  {
    name: "title",
    description: "Opening slide of the deck: the presentation title with an optional subtitle.",
    background,
    decor: [{ ...accentBar, fill: { ...accentBar.fill } }],
    slots: [
      {
        kind: "text",
        name: "title",
        x: 48,
        y: 150,
        w: 864,
        h: 140,
        description: "Presentation title: up to 60 characters (two lines).",
        required: true,
        role: "title",
        style: { font: "$heading", size: 44, color: "$text", bold: true, valign: "bottom" },
        fit: { minSize: 32 },
      },
      {
        kind: "text",
        name: "subtitle",
        x: 48,
        y: 302,
        w: 864,
        h: 60,
        description: "Subtitle: author, date or a short tagline, up to 120 characters.",
        style: { font: "$body", size: 22, color: "$muted" },
        fit: { minSize: 16 },
      },
    ],
  },
  {
    name: "section",
    description: "Divider that opens a new part of the deck. Use it between groups of slides.",
    background,
    decor: [{ ...accentBar, fill: { ...accentBar.fill } }],
    slots: [
      {
        kind: "text",
        name: "title",
        x: 48,
        y: 190,
        w: 864,
        h: 100,
        description: "Section title: up to 70 characters (two lines).",
        required: true,
        role: "title",
        style: { font: "$heading", size: 36, color: "$text", bold: true, valign: "bottom" },
        fit: { minSize: 26 },
      },
      {
        kind: "text",
        name: "subtitle",
        x: 48,
        y: 302,
        w: 864,
        h: 48,
        description: "One line under the section title: up to 70 characters.",
        style: { font: "$body", size: 20, color: "$muted" },
        fit: { minSize: 16 },
      },
    ],
  },
  {
    name: "title-content",
    description: "The default content slide: a title and a list of points or a paragraph of text.",
    background,
    decor: [],
    slots: [
      { ...header },
      body(
        "body",
        { x: 48, w: 864 },
        "Main text: up to 8 items of 70 characters, or up to 800 characters of plain paragraphs.",
        true,
      ),
    ],
  },
  {
    name: "two-columns",
    description: "Two texts side by side: a comparison, before and after, pros and cons.",
    background,
    decor: [],
    slots: [
      { ...header },
      body(
        "left",
        { x: 48, w: 420 },
        "Left column: up to 8 items of 35 characters, or up to 350 characters of text.",
        false,
      ),
      body(
        "right",
        { x: 492, w: 420 },
        "Right column: up to 8 items of 35 characters, or up to 350 characters of text.",
        false,
      ),
    ],
  },
  {
    name: "image-text",
    description:
      "A picture on the left with explaining text on the right. Use it for photos, screenshots and diagrams.",
    background,
    decor: [],
    slots: [
      { ...header },
      {
        kind: "image",
        name: "image",
        x: 48,
        y: 124,
        w: 420,
        h: 368,
        description: "Picture, cropped to fill a 420×368 frame; give alt text.",
        required: true,
        fit: "cover",
      },
      body(
        "body",
        { x: 492, w: 420 },
        "Text next to the picture: up to 8 items of 35 characters, or up to 350 characters of text.",
        false,
      ),
    ],
  },
  {
    name: "quote",
    description:
      "A single quotation in large type with its author. Use it for a key statement or customer feedback.",
    background,
    decor: [],
    slots: [
      {
        kind: "text",
        name: "quote",
        x: 120,
        y: 150,
        w: 720,
        h: 190,
        description: "The quotation without quote marks: up to 180 characters.",
        required: true,
        style: {
          font: "$body",
          size: 30,
          color: "$text",
          italic: true,
          align: "center",
          valign: "middle",
        },
        fit: { minSize: 20 },
      },
      {
        kind: "text",
        name: "author",
        x: 120,
        y: 352,
        w: 720,
        h: 40,
        description: "Who said it: up to 60 characters.",
        style: { font: "$body", size: 18, color: "$muted", align: "center" },
      },
    ],
  },
  {
    name: "blank",
    description: "An empty slide for free-form content added with canonical operations.",
    background,
    decor: [],
    slots: [],
  },
];

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Frozen: hosts derive their own template from a copy (`structuredClone`). */
export const defaultTemplate: Template = deepFreeze({
  version: FORMAT_VERSION,
  name: "default",
  size: { ...SLIDE },
  theme: {
    colors: {
      background: "#FFFFFF",
      text: "#1F2933",
      muted: "#52606D",
      line: "#CBD2D9",
      surface: "#F5F7FA",
      link: "#1D4ED8",
      accent1: "#2563EB",
      accent2: "#F59E0B",
      accent3: "#10B981",
      accent4: "#EF4444",
      accent5: "#8B5CF6",
      accent6: "#14B8A6",
    },
    fonts: { heading: "Arial", body: "Arial" },
  },
  layouts,
});
