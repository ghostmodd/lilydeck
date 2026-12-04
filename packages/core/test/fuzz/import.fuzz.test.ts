/**
 * 08-security.md, "Критерии приёмки": fuzzing the import on corrupted reference files gives
 * no exceptions and no hangs. Inputs are exported reference decks, damaged at the byte
 * level (flips, cuts, insertions) and at the XML level (parts re-packed after mutation).
 */
import fc from "fast-check";
import { expect, it } from "vitest";
import { exportPptx } from "../../src/export/index.ts";
import { importPptx } from "../../src/import/index.ts";
import { openZip, writeZip } from "../../src/internal/zip/index.ts";
import { validate } from "../../src/validate.ts";
import type { Deck } from "../../src/schema/deck.ts";
import shapeReference from "../../src/features/shape/fixtures/shape.deck.json" with { type: "json" };
import withAssets from "../../src/features/image/fixtures/with_assets.deck.json" with { type: "json" };
import { fixtureStore } from "../support/export.ts";
import { FUZZ_MS, budget } from "./budget.ts";

const timeout = FUZZ_MS + 60_000;
/** One import of a small file must finish well within this (no hang). */
const PER_IMPORT_MS = 5_000;

async function references(): Promise<Uint8Array[]> {
  const store = await fixtureStore();
  const files: Uint8Array[] = [];
  for (const deck of [shapeReference, withAssets] as Deck[]) {
    const exported = await exportPptx(deck, store);
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    files.push(exported.value);
  }
  return files;
}

async function checkImport(bytes: Uint8Array): Promise<void> {
  const started = Date.now();
  const result = await importPptx(bytes);
  expect(Date.now() - started).toBeLessThan(PER_IMPORT_MS);
  expect(result.ok).toBe(!result.diagnostics.some((d) => d.severity === "error"));
  if (result.ok) expect(validate(result.value.deck).ok).toBe(true);
  else expect(result.diagnostics.some((d) => d.code === "import/internal-error")).toBe(false);
}

type Mutation =
  | { kind: "flip"; at: number; value: number }
  | { kind: "cut"; at: number }
  | { kind: "insert"; at: number; bytes: number[] };

const arbMutation: fc.Arbitrary<Mutation> = fc.oneof(
  fc.record({
    kind: fc.constant("flip" as const),
    at: fc.nat(),
    value: fc.integer({ min: 0, max: 255 }),
  }),
  fc.record({ kind: fc.constant("cut" as const), at: fc.nat() }),
  fc.record({
    kind: fc.constant("insert" as const),
    at: fc.nat(),
    bytes: fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 16 }),
  }),
);

function mutate(bytes: Uint8Array, mutation: Mutation): Uint8Array {
  const at = mutation.at % Math.max(bytes.length, 1);
  switch (mutation.kind) {
    case "flip": {
      const copy = bytes.slice();
      copy[at] = mutation.value;
      return copy;
    }
    case "cut":
      return bytes.slice(0, at);
    case "insert":
      return Uint8Array.from([...bytes.slice(0, at), ...mutation.bytes, ...bytes.slice(at)]);
  }
}

it(
  "08: import of byte-corrupted exported files never throws and never hangs",
  async () => {
    const files = await references();
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: files.length - 1 }),
        fc.array(arbMutation, { minLength: 1, maxLength: 4 }),
        async (index, mutations) => {
          const bytes = mutations.reduce(mutate, files[index] as Uint8Array);
          await checkImport(bytes);
        },
      ),
      budget,
    );
  },
  timeout,
);

/** Tokens that are meaningful to the importer: attribute values, element names, numbers. */
const XML_EDITS = [
  ['val="', 'val="-'],
  ['sz="', 'sz="9'],
  ['x="', 'x="99999999999'],
  ['cx="', 'cx="-'],
  ["r:embed=", "r:link="],
  ['Target="', 'Target="../../'],
  ['type="title"', 'type="dt"'],
  ["<a:p>", "<a:p><a:fld><a:t>f</a:t></a:fld>"],
  ["<a:srgbClr", "<a:schemeClr"],
  ['rot="', 'rot="-'],
  ["</p:spTree>", "<p:grpSp><p:grpSpPr/></p:grpSp></p:spTree>"],
  ['name="lilideck:', 'name="lilideck:x'],
] as const;

it(
  "08: import of XML-mutated exported files never throws and never hangs",
  async () => {
    const files = await references();
    const parts = await Promise.all(
      files.map(async (file) => {
        const archive = openZip(file);
        if (!archive.ok) throw new Error("reference does not open");
        return Promise.all(
          archive.value.entries.map(async (entry) => {
            const data = await archive.value.read(entry);
            if (!data.ok) throw new Error("reference part does not read");
            return { name: entry.name, data: data.value };
          }),
        );
      }),
    );
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: parts.length - 1 }),
        fc.array(fc.tuple(fc.nat(), fc.nat({ max: XML_EDITS.length - 1 }), fc.nat()), {
          minLength: 1,
          maxLength: 6,
        }),
        async (index, edits) => {
          const entries = (parts[index] ?? []).map((p) => ({ ...p }));
          for (const [partIndex, editIndex, occurrence] of edits) {
            const part = entries[partIndex % entries.length];
            if (part === undefined || !/\.(xml|rels)$/.test(part.name)) continue;
            const [from, to] = XML_EDITS[editIndex] as readonly [string, string];
            const text = decoder.decode(part.data);
            const positions: number[] = [];
            for (let i = text.indexOf(from); i !== -1; i = text.indexOf(from, i + 1))
              positions.push(i);
            if (positions.length === 0) continue;
            const at = positions[occurrence % positions.length] as number;
            part.data = encoder.encode(text.slice(0, at) + to + text.slice(at + from.length));
          }
          await checkImport(
            writeZip(entries.map((e) => ({ name: e.name, data: e.data, compress: true }))),
          );
        },
      ),
      budget,
    );
  },
  timeout,
);
