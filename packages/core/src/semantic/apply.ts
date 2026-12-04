import { z } from "zod";
import { pointer } from "../diagnostics/pointer.ts";
import { createSink, diagnostic } from "../diagnostics/result.ts";
import type { Diagnostic, Result } from "../diagnostics/types.ts";
import { normalize } from "../normalize.ts";
import { AssetMetaSchema, type AssetMeta } from "../schema/asset.ts";
import type { Deck } from "../schema/deck.ts";
import { issuesToDiagnostics } from "../schema/issues.ts";
import { AssetIdSchema } from "../schema/primitives.ts";
import { hostObject, parseOptions } from "../schema/options.ts";
import { safeRecord } from "../schema/safe_record.ts";
import { validate } from "../validate.ts";
import { Batch, type Created } from "./batch.ts";
import { OP_HANDLERS, type OpHandler } from "./ops/index.ts";
import { MAX_OPS, OpSchema, type Op, type OpName } from "./ops/schema.ts";
import { themeResolver } from "./template/resolve.ts";
import type { Template } from "./template/schema.ts";
import { validateTemplate } from "./template/validate_template.ts";
import { checkedMeasurer, defaultMeasurer, type TextMeasurer } from "./text/measure.ts";

export interface ApplyContext {
  /** Needed by `addSlide`, `replaceSlide` and some `setSlot` calls. */
  template?: Template;
  /** Metadata of assets not yet in the deck manifest: the `meta` values of `AssetStore.put`. */
  assets?: Record<string, AssetMeta>;
  /** Precise text measurer; the built-in Arial estimator by default. */
  measurer?: TextMeasurer;
}

export interface ApplyValue {
  deck: Deck;
  /** What each operation created, by operation index; operations that created nothing are absent. */
  created: Created[];
}

/**
 * `ApplyContext` checked like any input (`schema/options.ts`): `data.source = "options"`,
 * paths into the context. The template is a document of its own: `validateTemplate`.
 */
const ApplyContextSchema = z.strictObject({
  template: z.unknown().optional(),
  assets: safeRecord(AssetIdSchema, AssetMetaSchema).optional(),
  measurer: hostObject<TextMeasurer>("a TextMeasurer", ["width", "knows"]).optional(),
});

/** `op/invalid` for every schema problem of an operation, with the path inside the batch. */
function opDiagnostics(
  issues: readonly z.core.$ZodIssue[],
  op: unknown,
  index: number,
): Diagnostic[] {
  return issuesToDiagnostics(issues, op).map((d) =>
    diagnostic("op/invalid", d.message, {
      path: pointer(index) + (d.path ?? ""),
      data: { ...d.data, reason: d.code },
    }),
  );
}

/**
 * Applies a batch of operations (04-semantic.md, "Применение"). Pure and synchronous:
 * the input deck is not changed; the result is a new deck in normal form that passed
 * `validate`. The batch is atomic: the first error stops it and the result has no deck.
 * Warnings and infos come with the deck.
 *
 * Paths: problems of operations point into the batch (`/3/slots/body`); problems of the
 * input deck, of the final deck and of `context.template` point into those documents;
 * problems of the context (unknown key, `assets`, a `measurer` without `width` and
 * `knows`) are `schema/*` diagnostics with `data.source = "options"` and paths into the
 * context (`/assets/…`). Throws `TypeError` (caller bugs) for a `context` that is neither
 * `undefined` nor an object, and when the host measurer breaks its contract (a width that
 * is not a finite number ≥ 0, `knows` that is not a boolean); exceptions of the measurer
 * propagate.
 */
export function apply(deck: Deck, ops: readonly Op[], context?: ApplyContext): Result<ApplyValue> {
  const checked = parseOptions("apply", ApplyContextSchema, context, "context");
  if (!checked.ok) return { ok: false, diagnostics: checked.diagnostics };
  const sink = createSink();
  const input = validate(deck);
  if (!input.ok) return { ok: false, diagnostics: input.diagnostics };

  if (!Array.isArray(ops)) {
    sink.add("op/invalid", "Operations must be an array.", { path: "" });
    return sink.result(undefined as never);
  }
  if (ops.length > MAX_OPS) {
    sink.add("op/too-many-ops", `A batch has at most ${MAX_OPS} operations.`, {
      path: "",
      data: { count: ops.length, max: MAX_OPS },
    });
    return sink.result(undefined as never);
  }

  let template: Template | undefined;
  if (checked.value.template !== undefined) {
    const valid = validateTemplate(checked.value.template);
    if (!valid.ok) return { ok: false, diagnostics: valid.diagnostics };
    template = valid.value;
  }
  const { measurer } = checked.value;

  const batch = new Batch(structuredClone(deck), sink, {
    template,
    theme: template === undefined ? undefined : themeResolver(template),
    assets: checked.value.assets ?? {},
    measurer: measurer === undefined ? defaultMeasurer : checkedMeasurer(measurer),
  });
  for (const [index, raw] of ops.entries()) {
    const parsed = OpSchema.safeParse(raw);
    if (!parsed.success) {
      sink.pushAll(opDiagnostics(parsed.error.issues, raw, index));
      return sink.result(undefined as never);
    }
    const op = parsed.data;
    const handler = OP_HANDLERS[op.op] as OpHandler<OpName>;
    handler(op, batch, index, pointer(index));
    if (sink.hasErrors()) return sink.result(undefined as never);
  }

  const result = normalize(batch.deck);
  const final = validate(result);
  sink.pushAll(final.diagnostics);
  return sink.result({ deck: result, created: batch.created });
}
