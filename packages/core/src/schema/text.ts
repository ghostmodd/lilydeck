import { z } from "zod";
import type { DiagnosticCode } from "../diagnostics/codes.ts";
import { LIMITS, PRECISION } from "./limits.ts";
import { annotate, withDefault } from "./meta.ts";
import { ColorSchema, FontNameSchema, decimal, pt, text } from "./primitives.ts";
import { LinkSchema } from "./common.ts";

export const RunSchema = z.strictObject({
  /** May contain `\n` (line break inside the paragraph) and `\t`. */
  text: text(LIMITS.runTextLength, { multiline: true }),
  font: FontNameSchema,
  size: pt(LIMITS.fontSize),
  color: ColorSchema,
  bold: withDefault(z.boolean(), false),
  italic: withDefault(z.boolean(), false),
  underline: withDefault(z.boolean(), false),
  strike: withDefault(z.boolean(), false),
  link: LinkSchema.exactOptional(),
});

export type Run = z.infer<typeof RunSchema>;

const ParagraphObjectSchema = z
  .strictObject({
    runs: z.array(RunSchema).min(1),
    align: withDefault(z.enum(["left", "center", "right", "justify"]), "left"),
    list: z.enum(["bullet", "number"]).exactOptional(),
    level: withDefault(z.int().min(LIMITS.listLevel.min).max(LIMITS.listLevel.max), 0),
    lineSpacing: withDefault(decimal(PRECISION.hundredths, LIMITS.lineSpacing), 1),
    spaceBefore: withDefault(pt(LIMITS.paragraphSpacing), 0),
    spaceAfter: withDefault(pt(LIMITS.paragraphSpacing), 0),
  })
  .superRefine((paragraph, ctx) => {
    if (paragraph.level !== undefined && paragraph.list === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["level"],
        message: "`level` is allowed only together with `list`.",
        params: { code: "schema/invalid-value" satisfies DiagnosticCode },
      });
    }
  });

/**
 * Normal form rule 7 (01-canonical.md): drop empty runs when the paragraph has
 * non-empty ones (if all are empty, the last one stays: it carries the properties of
 * `a:endParaRPr`), then merge neighbours whose properties other than `text` are equal.
 * Runs here are already normalized, so absent and default-valued fields compare equal.
 */
function mergeRuns(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.runs) || value.runs.length === 0) return value;
  const runs = value.runs as unknown[];
  const nonEmpty = runs.filter((r) => !(isRecord(r) && r.text === ""));
  const kept = nonEmpty.length > 0 ? nonEmpty : runs.slice(-1);
  const merged: unknown[] = [];
  for (const run of kept) {
    const previous = merged.at(-1);
    if (isRecord(previous) && isRecord(run) && sameRunProperties(previous, run)) {
      merged[merged.length - 1] = {
        ...previous,
        text: `${String(previous.text)}${String(run.text)}`,
      };
    } else {
      merged.push(run);
    }
  }
  return { ...value, runs: merged };
}

function sameRunProperties(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (typeof a.text !== "string" || typeof b.text !== "string") return false;
  const { text: _a, ...restA } = a;
  const { text: _b, ...restB } = b;
  return JSON.stringify(sortKeys(restA)) === JSON.stringify(sortKeys(restB));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, sortKeys(value[k])]),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const ParagraphSchema = annotate(ParagraphObjectSchema, { normalize: mergeRuns });

export type Paragraph = z.infer<typeof ParagraphSchema>;

export const DEFAULT_INSET = { l: 7.2, t: 3.6, r: 7.2, b: 3.6 } as const;

export const TextBodySchema = z.strictObject({
  paragraphs: z.array(ParagraphSchema).min(1),
  valign: withDefault(z.enum(["top", "middle", "bottom"]), "top"),
  inset: withDefault(
    z.strictObject({
      l: pt(LIMITS.spacing),
      t: pt(LIMITS.spacing),
      r: pt(LIMITS.spacing),
      b: pt(LIMITS.spacing),
    }),
    { ...DEFAULT_INSET },
  ),
  wrap: withDefault(z.boolean(), true),
});

export type TextBody = z.infer<typeof TextBodySchema>;

/** Text layout constants shared by export, render and the overflow estimator (01-canonical.md). */
export const TEXT_LAYOUT = {
  LINE_HEIGHT: 1.2,
  LIST_INDENT: 24,
  BULLET_CHAR: "•",
} as const;
