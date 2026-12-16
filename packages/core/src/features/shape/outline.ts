import { runsToMarkdown } from "../../internal/inline_markdown/serialize.ts";
import { plainText } from "../../internal/text/plain.ts";
import type { TextBody } from "../../schema/text.ts";
import type { TextItem, TextValue } from "../../schema/values.ts";
import type { FeatureOutliner } from "../contract.ts";
import type { Geometry, ShapeElement } from "./schema.ts";

export interface ShapeOutline {
  readonly id: string;
  readonly type: "shape";
  readonly geometry: Geometry;
  readonly role?: "title" | "body";
  readonly text?: TextValue;
}

interface Node {
  text: string;
  children: Node[];
}

const toItem = (node: Node): TextItem =>
  node.children.length === 0 ? node.text : { text: node.text, children: node.children.map(toItem) };

/**
 * Text body to a slot text value (04-semantic.md, Outline): a string with `\n` between
 * paragraphs, or a list when at least one paragraph is a list item. In a list, plain
 * paragraphs become level-0 items and a level deeper than its parent + 1 is attached
 * one level below the parent.
 */
export function textBodyToValue(body: TextBody): TextValue {
  const lines = body.paragraphs.map((p) => ({
    text: runsToMarkdown(p.runs),
    level: p.list === undefined ? 0 : (p.level ?? 0),
    list: p.list !== undefined,
  }));
  if (!lines.some((l) => l.list)) return lines.map((l) => l.text).join("\n");
  const roots: Node[] = [];
  const stack: Node[] = [];
  for (const line of lines) {
    const node: Node = { text: line.text, children: [] };
    const depth = Math.min(line.level, stack.length);
    stack.length = depth;
    const parent = stack.at(-1);
    (parent === undefined ? roots : parent.children).push(node);
    stack.push(node);
  }
  return roots.map(toItem);
}

export const shapeOutliner: FeatureOutliner<ShapeElement, ShapeOutline> = {
  outline(element) {
    return {
      id: element.id,
      type: "shape",
      geometry: element.geometry,
      ...(element.role === undefined ? {} : { role: element.role }),
      ...(element.text === undefined ? {} : { text: textBodyToValue(element.text) }),
    };
  },
  texts(element) {
    return element.text === undefined ? [] : [{ path: "/text", text: plainText(element.text) }];
  },
};
