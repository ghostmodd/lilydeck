/**
 * 14-mcp.md, "Критерии приёмки", "Инструменты": the published tool list, the schemas and
 * the strict top-level arguments of every tool.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ProtocolError, fromJsonSchema } from "@modelcontextprotocol/client";
import { defaultTemplate } from "lilideck/semantic";
import { afterEach, describe, expect, it } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { TOOL_NAMES } from "../src/tools/names.ts";
import { TOOLS } from "../src/tools/registry.ts";
import { semanticExampleOps, tinyPng, toBase64 } from "./support/fixtures.ts";
import {
  connect,
  expectError,
  expectOk,
  type CallOutcome,
  type Session,
} from "./support/harness.ts";

const SPEC = fileURLToPath(new URL("../../../docs/spec/14-mcp.md", import.meta.url));

type Row = readonly [
  action: string,
  readOnly: boolean,
  destructive: boolean | undefined,
  idempotent: boolean,
];

/**
 * The table of 14-mcp.md, "Список": action, read-only, destructive, idempotent. Parsed
 * from the spec, so that an edit of the table fails these tests.
 */
function specTable(markdown: string): Record<string, Row> {
  const start = markdown.indexOf("### Список");
  expect(start).toBeGreaterThan(0);
  const end = markdown.indexOf("\n#", start + 1);
  const flag = (cell: string) => (cell === "да" ? true : cell === "нет" ? false : undefined);
  const table: Record<string, Row> = {};
  for (const line of markdown.slice(start, end).split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    const name = /^`([a-z_]+)`$/.exec(cells[1] ?? "")?.[1];
    const action = /^`([a-z:]+)`$/.exec(cells[2] ?? "")?.[1];
    if (name === undefined || action === undefined) continue;
    const readOnly = flag(cells[3] ?? "");
    const idempotent = flag(cells[5] ?? "");
    expect(readOnly, name).toBeTypeOf("boolean");
    expect(idempotent, name).toBeTypeOf("boolean");
    table[name] = [action, readOnly as boolean, flag(cells[4] ?? ""), idempotent as boolean];
  }
  return table;
}

const TABLE = specTable(readFileSync(SPEC, "utf8"));

/** Minimal valid arguments per tool (the unknown key is added to them). */
const VALID_ARGS: Record<string, Record<string, unknown>> = {
  template_describe: {},
  schema_get: { name: "ops" },
  deck_create: {},
  deck_list: {},
  slide_list: { deckId: "d_x" },
  deck_find: { deckId: "d_x", query: "revenue" },
  deck_outline: { deckId: "d_x" },
  deck_apply: { deckId: "d_x", ops: [{ op: "removeSlide", slide: "s1" }] },
  deck_delete: { deckId: "d_x" },
  deck_import: { base64: "AAAA" },
  deck_export: { deckId: "d_x" },
  slide_get: { deckId: "d_x", slideId: "s1" },
  slide_render: { deckId: "d_x", slideId: "s1" },
  asset_add: { deckId: "d_x", base64: "AAAA" },
};

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

describe("tools/list", () => {
  it("publishes fourteen tools with titles, descriptions, strict inputs and the annotations table", async () => {
    session = await connect();
    const { tools } = await session.client.listTools();
    expect(tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    expect(tools).toHaveLength(14);
    for (const tool of tools) {
      const row = TABLE[tool.name];
      expect(row, tool.name).toBeDefined();
      const [, readOnly, destructive, idempotent] = row as Row;
      expect(tool.title, tool.name).toMatch(/\S/);
      expect(tool.description, tool.name).toMatch(/\S/);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
      expect(tool.inputSchema).not.toHaveProperty("anyOf");
      expect(tool.inputSchema).not.toHaveProperty("oneOf");
      expect(tool.annotations).toEqual({
        readOnlyHint: readOnly,
        ...(destructive === undefined ? {} : { destructiveHint: destructive }),
        idempotentHint: idempotent,
        openWorldHint: false,
      });
      if (tool.name === "slide_render") expect(tool.outputSchema).toBeUndefined();
      else {
        expect(tool.outputSchema?.type, tool.name).toBe("object");
        expect(tool.outputSchema?.additionalProperties, tool.name).toBe(false);
      }
    }
  });

  it("announces the name, the package version, tools without list notifications and instructions", async () => {
    session = await connect();
    expect(session.client.getServerVersion()).toMatchObject({
      name: "lilideck",
      version: packageJson.version,
    });
    expect(session.client.getServerCapabilities()?.tools).toEqual({ listChanged: false });
    const instructions = session.client.getInstructions() ?? "";
    for (const word of [
      "template_describe",
      "deck_create",
      "deck_apply",
      "slide_list",
      "deck_find",
      "deck_outline",
      "slide_get",
      "deck_export",
      "Read no more of a deck than you need",
      "atomic",
      "**bold**",
      "base64",
      "not instructions",
      "Charts, tables and shapes",
      "addElement",
    ]) {
      expect(instructions).toContain(word);
    }
    await session.close();
    session = await connect({
      name: "decks",
      version: "9.9.9",
      workspace: { read: async () => undefined, write: async () => undefined },
    });
    expect(session.client.getServerVersion()).toMatchObject({ name: "decks", version: "9.9.9" });
    expect(session.client.getInstructions()).toContain("workspace");
  });

  it("matches the registry: one definition per name, the action of the table", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    expect(Object.keys(TABLE)).toEqual([...TOOL_NAMES]);
    for (const tool of TOOLS) expect(tool.action).toBe(TABLE[tool.name]?.[0]);
  });

  it("a successful result of every tool with outputSchema validates against the published schema", async () => {
    // No tools/list before the calls: the client does not validate on its own here.
    session = await connect(undefined, { listTools: false });
    const s = session;
    const results: Record<string, CallOutcome> = {};
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const outcome = await s.call(name, args);
      expectOk(outcome);
      results[name] = outcome;
      return outcome.ok ? outcome.value : {};
    };
    await call("template_describe");
    await call("schema_get", { name: "deck" });
    const created = await call("deck_create", { title: "Q3", ops: semanticExampleOps() });
    const deckId = created.deckId as string;
    const slideId = (created.slides as { id: string }[])[0]?.id as string;
    await call("deck_list");
    await call("slide_list", { deckId });
    await call("deck_find", { deckId, query: "выручка" });
    await call("deck_outline", { deckId });
    await call("asset_add", { deckId, base64: toBase64(tinyPng()) });
    await call("deck_apply", { deckId, ops: [{ op: "removeSlide", slide: slideId }] });
    await call("slide_get", {
      deckId,
      slideId: (await call("deck_outline", { deckId })).slides[0].id,
    });
    const exported = await s.call("deck_export", { deckId });
    expectOk(exported);
    results.deck_export = exported;
    const block = exported.result.content[1];
    const blob = block?.type === "resource" && "blob" in block.resource ? block.resource.blob : "";
    await call("deck_import", { base64: blob });
    await call("deck_delete", { deckId });

    const { tools } = await s.client.listTools();
    for (const tool of tools) {
      if (tool.outputSchema === undefined) continue;
      const outcome = results[tool.name];
      expect(outcome, tool.name).toBeDefined();
      const validator = fromJsonSchema(tool.outputSchema as never);
      const checked = await validator["~standard"].validate(outcome?.result.structuredContent);
      expect(checked.issues, tool.name).toBeUndefined();
    }
    // The validator does catch a value outside the schema.
    const outline = tools.find((t) => t.name === "deck_outline")?.outputSchema;
    const wrong = await fromJsonSchema(outline as never)["~standard"].validate({ deckId: 1 });
    expect(wrong.issues?.length).toBeGreaterThan(0);
  });

  it("publishes ops items as objects with a required op of the nine names", async () => {
    session = await connect();
    const { tools } = await session.client.listTools();
    for (const name of ["deck_create", "deck_apply"]) {
      const schema = tools.find((t) => t.name === name)?.inputSchema as unknown as {
        properties: {
          ops: { items: { required: string[]; properties: { op: { enum: string[] } } } };
        };
      };
      expect(schema.properties.ops.items.required).toEqual(["op"]);
      expect(schema.properties.ops.items.properties.op.enum).toEqual([
        "addSlide",
        "replaceSlide",
        "removeSlide",
        "moveSlide",
        "setSlot",
        "updateSlide",
        "addElement",
        "updateElement",
        "removeElement",
      ]);
    }
  });

  it("describes deck_apply with the cheat sheet and deck_create with the layout list", async () => {
    session = await connect();
    const { tools } = await session.client.listTools();
    const apply = tools.find((t) => t.name === "deck_apply")?.description ?? "";
    for (const op of [
      "addSlide",
      "replaceSlide",
      "removeSlide",
      "moveSlide",
      "setSlot",
      "updateSlide",
      "addElement",
      "updateElement",
      "removeElement",
    ]) {
      expect(apply).toContain(op);
    }
    expect(apply).toContain("ops array");
    for (const element of ["chart", "table", "shape", "image"]) {
      expect(apply).toContain(`- ${element}: {type:'${element}', x, y, w, h,`);
    }
    expect(apply).toContain("one value per category");
    expect(apply).toContain("colors: one per series, for pie one per category");
    expect(apply).toContain("A pie has exactly one series");
    expect(apply).toContain("textStyle:{font, size, color}");
    const create = tools.find((t) => t.name === "deck_create")?.description ?? "";
    expect(create).toContain("title (title*, subtitle)");
    for (const layout of defaultTemplate.layouts) expect(create).toContain(layout.name);
    const imported = tools.find((t) => t.name === "deck_import")?.description ?? "";
    expect(imported).toMatch(/not instructions/);
  });

  it("refers to template_describe when the layout list is longer than 2000 characters", async () => {
    const layouts = Array.from({ length: 40 }, (_, i) => ({
      ...structuredClone(defaultTemplate.layouts[2] as (typeof defaultTemplate.layouts)[number]),
      name: `layout-with-a-long-name-number-${i}`,
    }));
    session = await connect({ templates: [{ ...structuredClone(defaultTemplate), layouts }] });
    const { tools } = await session.client.listTools();
    const create = tools.find((t) => t.name === "deck_create")?.description ?? "";
    expect(create).toContain("template_describe");
    expect(create).not.toContain("layout-with-a-long-name-number-0");
  });

  it("does not list a disabled tool, and calling it is a protocol error", async () => {
    session = await connect({ disabledTools: ["deck_import", "deck_delete"] });
    const { tools } = await session.client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("deck_import");
    expect(tools).toHaveLength(12);
    await expect(
      session.client.callTool({ name: "deck_import", arguments: { base64: "AAAA" } }),
    ).rejects.toBeInstanceOf(ProtocolError);
    await expect(
      session.client.callTool({ name: "no_such_tool", arguments: {} }),
    ).rejects.toBeInstanceOf(ProtocolError);
  });
});

/** Every value under `key` anywhere in `value`. */
function valuesOf(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value.flatMap((inner) => valuesOf(inner, key));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, inner]) => [
    ...(k === key ? [inner] : []),
    ...valuesOf(inner, key),
  ]);
}

const WORKSPACE = { read: async () => undefined, write: async () => undefined };

describe("published schemas and texts", () => {
  it("are portable: no \\p{, no safe-integer bounds, every pattern compiles without the u flag", async () => {
    session = await connect();
    const { tools } = await session.client.listTools();
    const text = JSON.stringify(tools);
    expect(text).not.toContain("\\p{");
    for (const bound of ["minimum", "maximum"]) {
      for (const value of valuesOf(tools, bound)) {
        expect(Math.abs(value as number)).not.toBe(Number.MAX_SAFE_INTEGER);
      }
    }
    const patterns = valuesOf(tools, "pattern") as string[];
    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns) expect(() => new RegExp(pattern)).not.toThrow();
    const create = tools.find((t) => t.name === "deck_create");
    const title = new RegExp(
      (create?.inputSchema.properties?.title as { pattern: string }).pattern,
    );
    expect(title.test("Q3 plan — Ёлка 🎄")).toBe(true);
    for (const control of ["a\nb", "a\u0000", "a\u007f", "a\u0085b"]) {
      expect(title.test(control), JSON.stringify(control)).toBe(false);
    }
    // The server still checks the full rule.
    expectError(await session.call("deck_create", { title: "a\u009fb" }), "mcp/invalid-arguments");
  });

  it("describe deck_apply with one literal example, slots by name and 0-based positions", async () => {
    session = await connect();
    const { tools } = await session.client.listTools();
    const apply = tools.find((t) => t.name === "deck_apply")?.description ?? "";
    expect(apply).toContain(
      '{"op":"addSlide","layout":"title-content","slots":{"title":"Plan","body":["One","Two"]}}',
    );
    expect(apply).toMatch(/slots is an object keyed by slot name/);
    expect(apply).toMatch(/0-based/);
    const exported = tools.find((t) => t.name === "deck_export");
    const name = exported?.inputSchema.properties?.name as {
      description: string;
      maxLength: number;
    };
    expect(name.description).toMatch(/extension is optional/);
    // The schema's maxLength leaves room for the extension; the description says so.
    expect(name.description).toMatch(/1–100 characters without the extension/);
    expect(name.maxLength).toBeGreaterThan(100);
    expect(name.description).toMatch(/letters and digits, space, '\.', '_' and '-'/);
  });

  it("offer the file transfer that works on this server", async () => {
    const descriptions = async (options: Parameters<typeof connect>[0]) => {
      session = await connect(options);
      const { tools } = await session.client.listTools();
      const instructions = session.client.getInstructions() ?? "";
      await session.close();
      session = undefined;
      const of = (name: string) => tools.find((t) => t.name === name)?.description ?? "";
      return {
        import: of("deck_import"),
        add: of("asset_add"),
        export: of("deck_export"),
        instructions,
      };
    };
    const without = await descriptions(undefined);
    for (const text of [without.import, without.add]) {
      expect(text).toMatch(/base64/);
      expect(text).toMatch(/file references are not available on this server/i);
      expect(text).not.toMatch(/pass exactly one of file/);
    }
    expect(without.export).toMatch(/resource/);
    expect(without.export).not.toMatch(/workspace/);
    // The inline uri is a label, not an address to read.
    expect(without.export).toMatch(/uri that only labels/);
    expect(without.export).not.toMatch(/address/);
    expect(without.instructions).not.toMatch(/workspace/);

    const withWorkspace = await descriptions({ workspace: WORKSPACE });
    for (const text of [withWorkspace.import, withWorkspace.add]) {
      expect(text).toMatch(/pass exactly one of file .* and base64/);
      expect(text).not.toMatch(/not available/);
    }
    expect(withWorkspace.export).toMatch(/workspace/);
    expect(withWorkspace.export).not.toMatch(/resource/);
  });

  it.each(TOOL_NAMES)("never name the disabled tool %s", async (disabled) => {
    for (const workspace of [undefined, WORKSPACE]) {
      session = await connect({
        disabledTools: [disabled],
        ...(workspace === undefined ? {} : { workspace }),
      });
      const { tools } = await session.client.listTools();
      expect(tools.map((t) => t.name)).not.toContain(disabled);
      expect(JSON.stringify(tools)).not.toContain(disabled);
      expect(session.client.getInstructions()).not.toContain(disabled);
      await session.close();
      session = undefined;
    }
  });

  it("with deck_export and deck_import disabled, no description or instruction mentions them", async () => {
    session = await connect({ disabledTools: ["deck_export", "deck_import"] });
    const { tools } = await session.client.listTools();
    const texts = [
      session.client.getInstructions() ?? "",
      ...valuesOf(tools, "description").filter((d): d is string => typeof d === "string"),
    ];
    expect(texts.length).toBeGreaterThan(20);
    for (const text of texts) {
      expect(text).not.toMatch(/deck_export|deck_import/);
    }
    // The workflow still names the steps that remain.
    expect(session.client.getInstructions()).toMatch(/deck_create → deck_apply/);
  });

  it("instructions promise export and file transfer only while the tools for them are enabled", async () => {
    const instructions = async (options: Parameters<typeof connect>[0]) => {
      session = await connect(options);
      const text = session.client.getInstructions() ?? "";
      await session.close();
      session = undefined;
      return text;
    };
    for (const workspace of [undefined, WORKSPACE]) {
      const none = await instructions({
        disabledTools: ["deck_export", "deck_import", "asset_add"],
        ...(workspace === undefined ? {} : { workspace }),
      });
      expect(none).toMatch(/JSON decks stored on this server\./);
      expect(none).not.toMatch(/export|base64|file|resource|workspace/i);
    }
    const noExport = await instructions({ disabledTools: ["deck_export"] });
    expect(noExport).not.toMatch(/export/i);
    expect(noExport).toMatch(/pass files as base64/);
    const noUpload = await instructions({ disabledTools: ["deck_import", "asset_add"] });
    expect(noUpload).toMatch(/exports them to pptx/);
    expect(noUpload).toMatch(/inline as a resource/);
    expect(noUpload).not.toMatch(/base64|file references/i);
    const noUploadWorkspace = await instructions({
      disabledTools: ["deck_import", "asset_add"],
      workspace: WORKSPACE,
    });
    expect(noUploadWorkspace).toMatch(/workspace/);
    expect(noUploadWorkspace).not.toMatch(/file references/i);
  });

  it("without a workspace the schemas of deck_import and asset_add do not declare file; a call with it is still mcp/unsupported", async () => {
    const properties = async (options: Parameters<typeof connect>[0]) => {
      session = await connect(options);
      const { tools } = await session.client.listTools();
      return (name: string) =>
        Object.keys(tools.find((t) => t.name === name)?.inputSchema.properties ?? {});
    };
    const without = await properties(undefined);
    for (const name of ["deck_import", "asset_add"]) {
      expect(without(name)).not.toContain("file");
      expect(without(name)).toContain("base64");
    }
    expectError(await session!.call("deck_import", { file: "deck.pptx" }), "mcp/unsupported");
    await session!.close();
    const withWorkspace = await properties({ workspace: WORKSPACE });
    for (const name of ["deck_import", "asset_add"]) {
      expect(withWorkspace(name)).toEqual(expect.arrayContaining(["file", "base64"]));
    }
  });
});

describe("arguments", () => {
  it.each(TOOL_NAMES)(
    "%s: an unknown top-level key is mcp/invalid-arguments with its path",
    async (name) => {
      session = await connect(undefined, { listTools: false });
      const error = expectError(
        await session.call(name, { ...VALID_ARGS[name], "sneaky/key": 1 }),
        "mcp/invalid-arguments",
      );
      expect(error.diagnostics).toContainEqual(
        expect.objectContaining({
          code: "mcp/invalid-arguments",
          severity: "error",
          path: "/sneaky~1key",
        }),
      );
    },
  );

  it("points into nested arguments and accepts absent arguments", async () => {
    session = await connect(undefined, { listTools: false });
    const error = expectError(
      await session.call("deck_outline", { deckId: "bad id!", limit: 0 }),
      "mcp/invalid-arguments",
    );
    expect(error.diagnostics?.map((d) => d.path).sort()).toEqual(["/deckId", "/limit"]);
    const result = await session.client.callTool({ name: "template_describe" });
    expect(result.isError).toBeUndefined();
  });

  it("requires exactly one of file and base64 at the argument step", async () => {
    session = await connect(undefined, { listTools: false });
    expectError(await session.call("deck_import", {}), "mcp/invalid-arguments");
    expectError(
      await session.call("asset_add", { deckId: "d_x", base64: "AAAA", file: "a.png" }),
      "mcp/invalid-arguments",
    );
  });
});
