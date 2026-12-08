/**
 * 14-mcp.md, "Критерии приёмки": the scenario `deck_create`, `deck_apply` with the example
 * of 04-semantic.md (without the chart slide), `deck_outline`, `deck_export` passes with no
 * errors and no warnings, in both protocol eras. The exported pptx imports back into the
 * server's deck without provenance labels, and the outline carries the slot values that
 * were sent (04-semantic.md: up to Markdown normalisation and defaults, none of which the
 * example hits).
 */
import { importPptx } from "lilideck/import";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import { fromBase64 } from "./support/binary_files.ts";
import { semanticExampleOps } from "./support/fixtures.ts";
import { connect, expectOk, type Session } from "./support/harness.ts";
import { storeContext, withoutLabels } from "./support/stored_decks.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

/** Diagnostics above `info`: the scenario must produce none. */
const loud = (diagnostics: { severity: string }[]) =>
  diagnostics.filter((d) => d.severity !== "info");

describe.each(["legacy", "modern"] as const)("acceptance scenario, %s era", (era) => {
  it("creates, applies the example, reads the outline and exports a pptx that imports back", async () => {
    const store = createMemoryDeckStore();
    session = await connect({ store }, { route: "http", era });
    const s = session;
    expect(s.client.getProtocolEra()).toBe(era);
    const ops = semanticExampleOps();

    const created = expectOk(await s.call("deck_create", { title: "Q3" }));
    expect(loud(created.diagnostics)).toEqual([]);
    const { deckId } = created;

    const applied = expectOk(await s.call("deck_apply", { deckId, ops }));
    expect(applied).toMatchObject({ revision: 2, changed: true, slideCount: 2 });
    expect(loud(applied.diagnostics)).toEqual([]);

    const outlined = expectOk(await s.call("deck_outline", { deckId }));
    expect(outlined).toMatchObject({ template: "default", slideCount: 2 });
    expect(outlined.nextOffset).toBeUndefined();
    expect(outlined.slides.map((slide: { layout: string }) => slide.layout)).toEqual([
      "title",
      "title-content",
    ]);
    // The slot values are those of the ops.
    const sent = ops.map((op) => (op as { slots: unknown }).slots);
    expect(outlined.slides.map((slide: { slots: unknown }) => slide.slots)).toEqual(sent);

    const exported = await s.call("deck_export", { deckId });
    const value = expectOk(exported);
    expect(value).toMatchObject({ name: "Q3.pptx", delivery: "inline", revision: 2 });
    expect(loud(value.diagnostics)).toEqual([]);

    const block = exported.result.content[1];
    if (block?.type !== "resource" || !("blob" in block.resource)) {
      return expect.fail("The export has no resource block with a blob.");
    }
    const imported = await importPptx(fromBase64(block.resource.blob));
    if (!imported.ok) return expect.fail(JSON.stringify(imported.diagnostics));
    expect(loud(imported.diagnostics)).toEqual([]);
    const record = await store.get(deckId, storeContext());
    expect(withoutLabels(imported.value.deck)).toEqual(withoutLabels(record!.deck));
  });
});
