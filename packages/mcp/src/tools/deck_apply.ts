/**
 * `deck_apply` (14-mcp.md): the only way to change a deck. The server checks only the
 * length of `ops`; the core judges the operations (decision M6), so any problem in them is
 * `mcp/operation-failed` with core diagnostics whose paths start at the `ops` array.
 * `expectedRevision` is compared before `apply`. The change is written by compare-and-swap
 * on the revision; a batch that changes nothing is not written (decision M18).
 */
import { apply, type Op } from "lilideck/semantic";
import { z } from "zod";
import { deckNotFound, ToolError } from "../errors.ts";
import type { DeckId } from "../types.ts";
import { defineTool, type ToolEnv } from "./contract.ts";
import { assetCatalog } from "./support/assets.ts";
import { operationFailed } from "./support/core_result.ts";
import { capDiagnostics } from "./support/diagnostics.ts";
import { changedSlides, outlineSlides } from "./support/outline.ts";
import {
  CreatedOut,
  DeckIdArg,
  OutlineSlideOut,
  diagnosticsOut,
  opsArg,
  publishOps,
} from "./support/schemas.ts";
import { deckTemplate } from "./support/templates.ts";
import { fitMutationResult } from "./support/truncate.ts";

/** `mcp/revision-conflict` with the revision the store holds now. */
async function revisionConflict(env: ToolEnv, deckId: DeckId, current?: number): Promise<never> {
  const revision = current ?? (await env.store.head(deckId))?.revision;
  if (revision === undefined) throw deckNotFound(deckId);
  throw new ToolError(
    "mcp/revision-conflict",
    `The deck is at revision ${revision}; read it again and send a batch for that revision.`,
    { data: { currentRevision: revision } },
  );
}

const Input = z.strictObject({
  deckId: DeckIdArg,
  ops: opsArg(1),
  expectedRevision: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Fail with mcp/revision-conflict unless the deck is at this revision."),
});

const Output = z.strictObject({
  deckId: DeckIdArg,
  revision: z.number().int().positive(),
  changed: z.boolean(),
  slideCount: z.number().int().nonnegative(),
  created: z.array(CreatedOut),
  createdOmitted: z.number().int().positive().optional(),
  slides: z.array(OutlineSlideOut),
  slidesOmitted: z.number().int().positive().optional(),
  removedSlides: z.array(z.string()),
  removedSlidesOmitted: z.number().int().positive().optional(),
  ...diagnosticsOut,
});

const DESCRIPTION = [
  "Applies a batch of 1–1000 operations to a deck, atomically: all of them or none.",
  "A rejected batch is mcp/operation-failed with diagnostics; their paths count from the ops array (/3/slots/body = slots.body of the fourth operation). Fix the operation and send the batch again.",
  'Example: {"op":"addSlide","layout":"title-content","slots":{"title":"Plan","body":["One","Two"]}}',
  "Operations (slots is an object keyed by slot name; at and to are 0-based positions):",
  "- addSlide {layout, slots?, notes?, at?}: a slide from a template layout.",
  "- replaceSlide {slide, layout, slots?, notes?}: rebuilds a slide from a layout, keeping its id.",
  "- removeSlide {slide}; moveSlide {slide, to}.",
  "- setSlot {slide, slot, value}: changes one slot; value null removes its element.",
  "- updateSlide {slide, set: {background?: {color: '#RRGGBB'}, notes?: string | null}}.",
  "- addElement {slide, element, at?}; updateElement {element, set}; removeElement {element}: canonical elements.",
  "Layouts and slots: template_describe. Canonical elements: schema_get 'ops' and 'deck'.",
  "Slot values: text is a string (\\n separates paragraphs) or a list: an array of strings or {text, children}. Inline Markdown: **bold**, *italic*, [text](https://…). A picture is {asset, alt}. Picture ids come from asset_add.",
  "Ids of new slides and elements come back in created; use them in the next batch, not in the same one.",
  "Pass expectedRevision to fail with mcp/revision-conflict if someone changed the deck.",
  "Returns the new revision, the outline of added and changed slides, removed slide ids and diagnostics (text/overflow: the text does not fit, shorten it).",
].join("\n");

export const deckApply = defineTool({
  name: "deck_apply",
  title: "Apply operations to a deck",
  description: DESCRIPTION,
  action: "deck:write",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  input: Input,
  publish: publishOps,
  output: Output,
  deckId: (args) => args.deckId,
  locks: true,
  async handler(args, env) {
    const { settings } = env;
    const record = await env.store.get(args.deckId);
    if (record === undefined) throw deckNotFound(args.deckId);
    if (args.expectedRevision !== undefined && args.expectedRevision !== record.revision) {
      await revisionConflict(env, record.id, record.revision);
    }
    const template = deckTemplate(record.deck, record.meta, settings);
    const applied = apply(record.deck, args.ops as readonly Op[], {
      ...(template === undefined ? {} : { template }),
      assets: await assetCatalog(env, record.id),
      ...(settings.measurer === undefined ? {} : { measurer: settings.measurer }),
    });
    if (!applied.ok)
      operationFailed(applied.diagnostics, "The batch was rejected; the deck is unchanged.");
    const { deck, created } = applied.value;
    const diagnostics = capDiagnostics(applied.diagnostics, settings.limits.maxDiagnostics);
    const unchanged = JSON.stringify(deck) === JSON.stringify(record.deck);
    let revision = record.revision;
    if (!unchanged) {
      const written = await env.store.update(record.id, {
        deck,
        expectedRevision: record.revision,
      });
      if (!written.ok) {
        if (written.reason === "not-found") throw deckNotFound(record.id);
        await revisionConflict(env, record.id);
      } else {
        revision = written.record.revision;
        await env.deckChanged({
          type: "updated",
          deckId: record.id,
          revision,
          before: record.deck,
          after: deck,
        });
      }
    }
    const { changed, removed } = changedSlides(record.deck, deck);
    return fitMutationResult(
      {
        deckId: record.id,
        revision,
        changed: !unchanged,
        slideCount: deck.slides.length,
        created,
        slides: outlineSlides(deck, new Set(changed)),
        removedSlides: removed,
        ...diagnostics,
      },
      settings.limits.maxResultChars,
    );
  },
});
