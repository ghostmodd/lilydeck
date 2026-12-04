/**
 * Output safety check of `renderSlide` (07-render.md, "Безопасность вывода"), shared by
 * the unit, fuzz and browser tests. The output is parsed with a real HTML parser (parse5,
 * the WHATWG algorithm), so whatever a browser would build from the string is checked,
 * not the string itself.
 */
import { parseFragment } from "parse5";
import { CSS_PROPERTIES, HTML_ATTRIBUTES } from "../../src/render/html.ts";

/** 07, written out independently of the implementation. */
export const SPEC_TAGS: ReadonlySet<string> = new Set([
  "div",
  "p",
  "span",
  "br",
  "a",
  "img",
  "table",
  "colgroup",
  "col",
  "tbody",
  "tr",
  "td",
  "svg",
  "g",
  "path",
  "rect",
  "ellipse",
  "line",
  "polygon",
  "text",
  "tspan",
]);

const SPEC_HTML_ATTRIBUTES = ["class", "style", "href", "target", "rel", "src", "alt"];
const SPEC_TABLE_ATTRIBUTES = ["colspan", "rowspan"];
/** "Geometry and presentation attributes of SVG": the builder's list minus the HTML ones. */
const SVG_ATTRIBUTES = HTML_ATTRIBUTES.filter(
  (a) => !SPEC_HTML_ATTRIBUTES.includes(a) && !SPEC_TABLE_ATTRIBUTES.includes(a),
);
const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  ...SPEC_HTML_ATTRIBUTES,
  ...SPEC_TABLE_ATTRIBUTES,
  ...SVG_ATTRIBUTES,
]);
const DATA_ATTRIBUTE = /^data-lilideck-[a-z]+(?:-[a-z]+)*$/;
const CSS: ReadonlySet<string> = new Set(CSS_PROPERTIES);

const LINK_SCHEME = /^(?:https?|mailto):/i;
const ASSET_SCHEME = /^(?:blob:|https?:|data:image\/(?:png|jpeg|gif)[;,])/i;
const FORBIDDEN_CSS = /url\(|expression\(|javascript:|@import|\\/i;

interface Node {
  nodeName: string;
  attrs?: { name: string; value: string }[];
  childNodes?: Node[];
  content?: Node;
}

export interface SafetyReport {
  problems: string[];
  /** Number of elements per tag name, for assertions on structure. */
  tags: Map<string, number>;
  /** Every `src` value. */
  sources: string[];
}

/** Parses `html` as a body fragment and lists every violation of 07. */
export function checkRenderedHtml(html: string): SafetyReport {
  const problems: string[] = [];
  const tags = new Map<string, number>();
  const sources: string[] = [];
  const fragment = parseFragment(html) as Node;
  const roots = fragment.childNodes ?? [];
  if (roots.length !== 1 || roots[0]?.nodeName !== "div") {
    problems.push(`expected one root <div>, got ${roots.map((n) => n.nodeName).join(", ")}`);
  }
  const visit = (node: Node): void => {
    const name = node.nodeName;
    if (name === "#text") return;
    if (name.startsWith("#")) {
      problems.push(`unexpected node ${name}`);
    } else {
      tags.set(name, (tags.get(name) ?? 0) + 1);
      if (!SPEC_TAGS.has(name)) problems.push(`tag <${name}> is not whitelisted`);
      for (const { name: attr, value } of node.attrs ?? []) {
        if (/^on/i.test(attr)) problems.push(`event handler ${attr} on <${name}>`);
        if (!ALLOWED_ATTRIBUTES.has(attr) && !DATA_ATTRIBUTE.test(attr)) {
          problems.push(`attribute ${attr} on <${name}> is not whitelisted`);
        }
        if (attr === "href" && !LINK_SCHEME.test(value)) problems.push(`href ${value}`);
        if (attr === "src") {
          sources.push(value);
          if (!ASSET_SCHEME.test(value)) problems.push(`src ${value}`);
        }
        if (attr === "style") checkStyle(value, name, problems);
      }
      if (name === "img" && !/image-orientation:none/.test(attrValue(node, "style"))) {
        problems.push("<img> without image-orientation: none");
      }
    }
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content !== undefined) visit(node.content);
  };
  for (const root of roots) visit(root);
  return { problems, tags, sources };
}

function attrValue(node: Node, name: string): string {
  return node.attrs?.find((a) => a.name === name)?.value ?? "";
}

function checkStyle(value: string, tag: string, problems: string[]): void {
  if (FORBIDDEN_CSS.test(value)) problems.push(`style of <${tag}>: ${value}`);
  if (/z-index/i.test(value)) problems.push(`z-index on <${tag}>`);
  for (const declaration of value.split(";")) {
    if (declaration === "") continue;
    const property = declaration.slice(0, declaration.indexOf(":"));
    if (!CSS.has(property)) problems.push(`CSS property "${property}" on <${tag}>`);
  }
}
