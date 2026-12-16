/**
 * `deck_apply` (14-mcp.md): the only way to change a deck. The server checks only the
 * length of `ops`; the core judges the operations (decision M6), so any problem in them is
 * `mcp/operation-failed` with core diagnostics whose paths start at the `ops` array.
 * `expectedRevision` is compared before `apply`. The change is written by compare-and-swap
 * on the revision; a batch that changes nothing is not written (decision M18). The result
 * holds a short record of every added and changed slide, not its text (decision M26), and
 * only the diagnostics that concern the batch (decision M28).
 */
import { apply, type Op } from "lilideck/semantic";
import { z } from "zod";
import { deckNotFound, ToolError } from "../errors.ts";
import type { DeckId } from "../types.ts";
import { defineTool, type ToolEnv } from "./contract.ts";
import { assetCatalog } from "./support/assets.ts";
import { operationFailed } from "./support/core_result.ts";
import { capDiagnostics } from "./support/diagnostics.ts";
import { batchDiagnostics, changedSlides } from "./support/outline.ts";
import { CreatedOut, DeckIdArg, diagnosticsOut, opsArg, publishOps } from "./support/schemas.ts";
import { SlideSummaryOut, slideSummaries } from "./support/summary.ts";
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
  slides: z.array(SlideSummaryOut),
  slidesOmitted: z.number().int().positive().optional(),
  removedSlides: z.array(z.string()),
  removedSlidesOmitted: z.number().int().positive().optional(),
  ...diagnosticsOut,
});

/**
 * The literal chart operation of the description; a test applies it to a deck whose first
 * slide is `s1`.
 */
export const CHART_EXAMPLE =
  '{"op":"addElement","slide":"s1","element":{"type":"chart","x":60,"y":130,"w":840,"h":360,' +
  '"chart":"bar","categories":["Q1","Q2","Q3"],"series":[{"name":"2025","values":[12,15,18]},' +
  '{"name":"2026","values":[14,17,21]}],"legend":"bottom","textStyle":{"font":"Arial",' +
  '"size":12,"color":"#1F2933"},"colors":["#2563EB","#F59E0B"]}}';

/**
 * The literal pointer operation of the description; a test applies it to a shape `e1`
 * with one paragraph of one run.
 */
export const POINTER_EXAMPLE =
  '{"op":"updateElement","element":"e1","set":{"/text/paragraphs/0/runs/0/text":"Revenue",' +
  '"/text/paragraphs/0/runs/0/color":"#2563EB"}}';

const DESCRIPTION = [
  "Applies a batch of 1–1000 operations to a deck, atomically: all of them or none.",
  "A rejected batch is mcp/operation-failed with diagnostics; their paths count from the ops array (/3/slots/body = slots.body of the fourth operation). Fix the operation and send the batch again.",
  'Example: {"op":"addSlide","layout":"title-content","slots":{"title":"Plan","body":["One","Two"]}}',
  "Operations (slots is an object keyed by slot name; at and to are 0-based positions):",
  "- addSlide {layout, slots?, notes?, at?}: a slide from a template layout.",
  "- replaceSlide {slide, layout, slots?, notes?}: rebuilds a slide from a layout, keeping its id.",
  "- removeSlide {slide}; moveSlide {slide, to}.",
  "- setSlot {slide, slot, value}: changes one slot; value null removes its element.",
  "- updateSlide {slide, set: {background?: {color: '#RRGGBB'} | {image: asset id}, notes?: string | null}}.",
  "- addElement {slide, element, at?}; updateElement {element, set}; removeElement {element}: canonical elements, see Elements below.",
  "Layouts and slots: template_describe.",
  "Slot values: text is a string (\\n separates paragraphs) or a list: an array of strings or {text, children}. Inline Markdown: **bold**, *italic*, [text](https://…). A picture is {asset, alt}. Picture ids come from asset_add.",
  "Ids of new slides and elements come back in created; use them in the next batch, not in the same one.",
  "Elements: charts, tables and shapes have no slots; add them with addElement. Every element has type and a frame x, y, w, h in points from the top-left corner of the slide. Slide size, theme colors and fonts: template_describe. A color is '#RRGGBB' in upper case.",
  "- chart: {type:'chart', x, y, w, h, chart:'bar'|'line'|'pie', categories:[string], series:[{name, values:[number|null]}], textStyle:{font, size, color}, colors:[color]}. Every series has one value per category; null is a gap. colors: one per series, for pie one per category. A pie has exactly one series of non-negative values.",
  "  Optional: title; legend 'top'|'bottom'|'left'|'right' (absent: no legend); dataLabels true; valueFormat '0'|'0.0'|'0.00'|'#,##0'|'#,##0.0'|'#,##0.00'|'0%'|'0.0%'|'0.00%'. Bar and line: categoryAxisTitle, valueAxisTitle, valueScale {min?, max?, majorUnit?}, gridlines, categoryAxis, valueAxis (false hides). Bar: direction 'vertical'|'horizontal', grouping 'clustered'|'stacked'|'percentStacked', gapWidth 0–500, overlap -100–100 (clustered only).",
  "  Combo: in a vertical bar chart a series with kind:'line' is drawn as a line; a line series may take axis:'secondary' (then secondaryAxisTitle, secondaryValueFormat, secondaryScale) and showLine:false. A series may set its own dataLabels (not on pie) and labelPosition: bars 'outEnd'|'inEnd'|'ctr'|'inBase' (no 'outEnd' when stacked), lines 't'|'b'|'l'|'r'|'ctr', pie 'bestFit'|'outEnd'|'inEnd'|'ctr'.",
  `  Chart example: ${CHART_EXAMPLE}`,
  "- table: {type:'table', x, y, w, h, columns:[width], rows:[{height, cells:[cell|null]}]}: one position per column; a cell with colSpan/rowSpan covers the positions to its right and below, which are null. cell: {text?, fill?:{color}, border?:{l?, t?, r?, b?:{color, width}}}.",
  "- text of a cell or shape: {paragraphs:[{runs:[{text, font, size, color, bold?, italic?, underline?, strike?, link?:{url}|{slide}}], align?:'left'|'center'|'right'|'justify', list?:'bullet'|'number', level?}], valign?:'top'|'middle'|'bottom'}.",
  "- shape: {type:'shape', x, y, w, h, geometry:'rect', fill?:{color, opacity?}, stroke?:{color, width}, text?, rotation?, flipH?, flipV?}.",
  "- image: {type:'image', x, y, w, h, asset, alt?, crop?:{l, t, r, b} (fractions), mask?:'ellipse', opacity?, rotation?}. Its asset is an id from asset_add.",
  "updateElement set replaces top-level fields of the element, null removes an optional one; id and type never change.",
  "A set key that starts with / is a JSON Pointer inside the element: it changes one place and keeps the rest, so a word, a color or one table cell needs no copy of the whole text or rows. It goes only through places that exist (read them with slide_get); an array item is replaced, never inserted.",
  `Pointer example: ${POINTER_EXAMPLE}`,
  "Element ids: created or slide_get. Every field and limit: schema_get 'ops'.",
  "Pass expectedRevision to fail with mcp/revision-conflict if someone changed the deck.",
  "Returns the new revision, a short record of every added and changed slide (id, index, layout, title, element counts; the text you sent is not echoed), removed slide ids and diagnostics of this batch (text/overflow: the text does not fit, shorten it; with data.before it did not fit before your change either, and getting back to that ratio is enough). Warnings about slides the batch did not change are not repeated.",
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
    const { changed, removed } = changedSlides(record.deck, deck);
    const diagnostics = capDiagnostics(
      batchDiagnostics(applied.diagnostics, deck, changed),
      settings.limits.maxDiagnostics,
    );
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
    return fitMutationResult(
      {
        deckId: record.id,
        revision,
        changed: !unchanged,
        slideCount: deck.slides.length,
        created,
        slides: slideSummaries(deck, new Set(changed)),
        removedSlides: removed,
        ...diagnostics,
      },
      settings.limits.maxResultChars,
    );
  },
});
