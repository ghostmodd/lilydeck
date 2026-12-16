/**
 * 14-mcp.md, "Скиллы для агента": the skills in `skills/` teach an agent by literal tool
 * calls, and a call that the server rejects would teach it the wrong thing. This test
 * replays every tagged example of every skill, in file order, through the real protocol
 * client.
 *
 * The tags are the info strings of fenced blocks:
 * - `json <tool>`: the arguments of a call. It must succeed with no diagnostics except
 *   `op/slot-unfilled`;
 * - `json <tool> reports=<code>[,<code>]`: it must succeed with exactly these diagnostic
 *   codes (again not counting `op/slot-unfilled`);
 * - `json <tool> fails=<code>`: it must fail with this error code, or with
 *   `mcp/operation-failed` and a diagnostic of this code;
 * - `json result`: a part of the result of the call above it (`toMatchObject`).
 *
 * Ids in a skill are placeholders: a deck id stands for the deck that the latest
 * `deck_create` or `deck_import` of the file made, an asset id for the latest `asset_add`.
 * Every file that an `asset_add` example names is a 1200×800 PNG in the workspace.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../src/tools/names.ts";
import { makePng } from "./support/fixtures.ts";
import { connect, type Session } from "./support/harness.ts";
import { createMemoryWorkspace } from "./support/workspace.ts";

const SKILLS = fileURLToPath(new URL("../../../skills/", import.meta.url));
const names = readdirSync(SKILLS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

interface Block {
  /** A tool name or `"result"`. */
  kind: string;
  attributes: string;
  text: string;
  /** 1-based line of the opening fence, for messages. */
  line: number;
}

function blocks(markdown: string): Block[] {
  const lines = markdown.split("\n");
  const found: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^```json (\w+)(?: (.+))?$/.exec(lines[i] as string);
    if (open === null) continue;
    const line = i + 1;
    const body: string[] = [];
    for (i++; i < lines.length && lines[i] !== "```"; i++) body.push(lines[i] as string);
    found.push({ kind: open[1] as string, attributes: open[2] ?? "", text: body.join("\n"), line });
  }
  return found;
}

/** Blocks that are not tool calls. */
const NOT_CALLS = ["result"];

const DECK_ID = /"d_[A-Za-z0-9_-]{16}"/g;
const ASSET_ID = /"[0-9a-f]{32}"/g;
const attribute = (block: Block, name: string) =>
  new RegExp(`(?:^| )${name}=(\\S+)`).exec(block.attributes)?.[1];

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

describe("skills/", () => {
  it("has the four skills of the spec", () => {
    expect(names).toEqual([
      "lilideck-backgrounds-decor",
      "lilideck-charts-tables",
      "lilideck-create-deck",
      "lilideck-edit-deck",
    ]);
  });

  describe.each(names)("%s", (name) => {
    const markdown = readFileSync(`${SKILLS}${name}/SKILL.md`, "utf8");

    it("has front matter a skill loader accepts", () => {
      const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(markdown);
      expect(front).not.toBeNull();
      expect(front?.[1]).toBe(name);
      expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(name.length).toBeLessThanOrEqual(64);
      expect(front?.[2]?.length).toBeLessThanOrEqual(1024);
    });

    it("refers only to skills and tools that exist", () => {
      for (const [, skill] of markdown.matchAll(/`(lilideck-[a-z-]+)`/g)) {
        expect(names).toContain(skill);
      }
      for (const block of blocks(markdown)) {
        if (!NOT_CALLS.includes(block.kind)) expect(TOOL_NAMES).toContain(block.kind);
      }
    });

    it("every example call does what the skill says", async () => {
      const examples = blocks(markdown);
      expect(examples.filter((block) => block.kind !== "result").length).toBeGreaterThan(0);

      const files: Record<string, Uint8Array> = {};
      for (const block of examples) {
        if (block.kind !== "asset_add") continue;
        const { file } = JSON.parse(block.text) as { file?: string };
        if (file !== undefined) files[file] = makePng(1200, 800);
      }
      session = await connect({ workspace: createMemoryWorkspace(files) });

      let deckId = "";
      let assetId = "";
      const resolve = (text: string) =>
        text
          .replaceAll(DECK_ID, JSON.stringify(deckId))
          .replaceAll(ASSET_ID, JSON.stringify(assetId));
      let last: Record<string, unknown> | undefined;

      for (const block of examples) {
        const where = `${name}/SKILL.md:${block.line}`;
        if (block.kind === "result") {
          expect(last, where).toMatchObject(JSON.parse(resolve(block.text)) as object);
          continue;
        }
        const outcome = await session.call(
          block.kind,
          JSON.parse(resolve(block.text)) as Record<string, unknown>,
        );
        const fails = attribute(block, "fails");
        if (fails !== undefined) {
          if (outcome.ok) expect.fail(`${where}: expected ${fails}, got success`);
          const codes = [
            outcome.error.code,
            ...(outcome.error.diagnostics ?? []).map((d) => d.code),
          ];
          expect(codes, where).toContain(fails);
          last = { error: outcome.error };
          continue;
        }
        if (!outcome.ok) expect.fail(`${where}: ${JSON.stringify(outcome.error)}`);
        const { value } = outcome;
        const reported = ((value.diagnostics ?? []) as { code: string }[])
          .map((d) => d.code)
          .filter((code) => code !== "op/slot-unfilled");
        const expected = attribute(block, "reports")?.split(",") ?? [];
        expect([...new Set(reported)].sort(), where).toEqual([...expected].sort());
        if (block.kind === "deck_create" || block.kind === "deck_import") deckId = value.deckId;
        if (block.kind === "asset_add") assetId = value.asset.id;
        last = value;
      }
    });
  });
});
