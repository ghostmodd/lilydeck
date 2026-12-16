/**
 * 14-mcp.md, "Критерии приёмки", "Транспорты": the built executable, started with
 * `--workspace`, answers a stdio client on `tools/list`, creates a deck, exports it, and the
 * pptx lies in the workspace; standard output carries nothing but protocol messages. Both
 * protocol eras are covered. The package is built into its own folder under `.vitest/`
 * (git-ignored), never into `dist`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "tsdown";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { semanticExampleOps } from "../support/fixtures.ts";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const dist = join(packageRoot, ".vitest", "built-stdio-e2e");
const bin = join(dist, "bin.js");

beforeAll(async () => {
  await build({
    config: join(packageRoot, "tsdown.config.ts"),
    cwd: packageRoot,
    outDir: dist,
    dts: false,
    clean: true,
    logLevel: "silent",
  });
}, 120_000);
afterAll(() => rm(dist, { recursive: true, force: true }));

let workspace: string;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "lilideck-e2e-"));
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

interface ToolResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content: { type: string; text?: string }[];
}

describe.each(["legacy", "modern"] as const)("stdio e2e, %s era", (era) => {
  it("lists fourteen tools, creates a deck, exports it into the workspace and imports it back", async () => {
    const client = new Client(
      { name: "lilideck-e2e", version: "1.0.0" },
      era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
    );
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bin, "--workspace", workspace],
      stderr: "pipe",
    });
    const stderr: string[] = [];
    transport.stderr?.on("data", (chunk: Buffer) => stderr.push(String(chunk)));
    await client.connect(transport);
    try {
      expect(client.getProtocolEra()).toBe(era);
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = (await client.callTool({ name, arguments: args })) as ToolResult;
        expect(result.isError ?? false, JSON.stringify(result.content)).toBe(false);
        return result.structuredContent as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      };

      const { tools } = await client.listTools();
      expect(tools).toHaveLength(14);
      expect(tools.map((tool) => tool.name)).toContain("deck_export");

      const created = await call("deck_create", { title: "End to end" });
      const deckId = created.deckId as string;
      expect(deckId).toMatch(/^d_[A-Za-z0-9_-]{16}$/);
      await call("deck_apply", { deckId, ops: semanticExampleOps() });
      const outline = await call("deck_outline", { deckId });
      expect(outline.slideCount).toBeGreaterThan(0);

      const exported = await call("deck_export", { deckId, name: "e2e" });
      expect(exported).toMatchObject({ delivery: "workspace", name: "e2e.pptx", file: "e2e.pptx" });
      expect(await readdir(workspace)).toEqual(["e2e.pptx"]);
      const bytes = await readFile(join(workspace, "e2e.pptx"));
      expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(bytes.length).toBe(exported.bytes);

      const imported = await call("deck_import", { file: exported.file });
      expect(imported.slideCount).toBe(outline.slideCount);
      expect(imported.deckId).not.toBe(deckId);
    } finally {
      await client.close();
    }
  });
});

/** Spawns the executable with raw pipes; resolves its collected output when it exits. */
function spawnRaw(args: string[]) {
  const child = spawn(process.execPath, [bin, ...args], { stdio: ["pipe", "pipe", "pipe"] });
  const out: string[] = [];
  const err: string[] = [];
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => out.push(chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => err.push(chunk));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    child.on("close", (code, signal) => resolve({ code, signal })),
  );
  return { child, exited, stdout: () => out.join(""), stderr: () => err.join("") };
}

const send = (child: ChildProcess, message: unknown) =>
  child.stdin?.write(`${JSON.stringify(message)}\n`);

async function waitFor(check: () => boolean, ms = 10_000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("Timed out waiting for the process.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "raw", version: "1" },
  },
};

describe("stdio process", () => {
  it("writes nothing but JSON-RPC messages to stdout, one per line, and exits 0 when stdin ends", async () => {
    const proc = spawnRaw([]);
    send(proc.child, initialize);
    send(proc.child, { jsonrpc: "2.0", method: "notifications/initialized" });
    send(proc.child, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    send(proc.child, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "deck_create", arguments: { title: "raw" } },
    });
    send(proc.child, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "deck_import", arguments: { file: "no-workspace.pptx" } },
    });
    send(proc.child, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope" } });
    await waitFor(() => proc.stdout().split("\n").filter(Boolean).length >= 5);
    proc.child.stdin?.end();
    const { code, signal } = await proc.exited;
    expect({ code, signal }).toEqual({ code: 0, signal: null });

    const lines = proc.stdout().split("\n");
    expect(lines.at(-1)).toBe("");
    const messages = lines.slice(0, -1).map((line) => {
      expect(line, "an empty line on stdout").not.toBe("");
      return JSON.parse(line) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    });
    expect(messages.length).toBeGreaterThanOrEqual(5);
    for (const message of messages) expect(message.jsonrpc).toBe("2.0");
    expect(messages.find((m) => m.id === 2)?.result.tools).toHaveLength(14);

    // The notice that file references are unavailable goes to stderr, never to stdout.
    expect(proc.stderr()).toMatch(/no --workspace.*file references are unavailable/);
    expect(proc.stdout()).not.toContain("no --workspace");
  });

  it("with --workspace, through apply, export and import, stdout carries exactly the responses", async () => {
    const proc = spawnRaw(["--workspace", workspace]);
    const messages = () =>
      proc
        .stdout()
        .split("\n")
        .filter((line) => line !== "");
    /** Sends a request and waits for the line answering it; parses the tool result. */
    const request = async (id: number, method: string, params?: unknown) => {
      send(proc.child, { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
      await waitFor(() => proc.stdout().includes(`"id":${id}`) && proc.stdout().endsWith("\n"));
      const line = messages().find((text) => (JSON.parse(text) as { id?: number }).id === id);
      return JSON.parse(line as string) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    const call = async (id: number, name: string, args: Record<string, unknown>) => {
      const answer = await request(id, "tools/call", { name, arguments: args });
      expect(answer.result?.isError ?? false, JSON.stringify(answer)).toBe(false);
      return answer.result.structuredContent as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    };

    await request(1, "initialize", initialize.params);
    send(proc.child, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect((await request(2, "tools/list")).result.tools).toHaveLength(14);
    const { deckId } = await call(3, "deck_create", { title: "raw e2e" });
    await call(4, "deck_apply", { deckId, ops: semanticExampleOps() });
    const exported = await call(5, "deck_export", { deckId, name: "raw" });
    expect(exported).toMatchObject({ delivery: "workspace", file: "raw.pptx" });
    const imported = await call(6, "deck_import", { file: exported.file });
    expect(imported.deckId).toMatch(/^d_/);
    proc.child.stdin?.end();
    const { code, signal } = await proc.exited;
    expect({ code, signal }).toEqual({ code: 0, signal: null });

    // Every line is a JSON-RPC message, and there are exactly as many as responses.
    expect(proc.stdout().endsWith("\n")).toBe(true);
    const lines = proc.stdout().split("\n").slice(0, -1);
    const parsed = lines.map((line) => {
      expect(() => JSON.parse(line), line).not.toThrow();
      return JSON.parse(line) as { jsonrpc?: unknown; id?: unknown };
    });
    for (const message of parsed) expect(message.jsonrpc).toBe("2.0");
    expect(parsed.map((message) => message.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await readdir(workspace)).toEqual(["raw.pptx"]);
  });

  it.each(["SIGTERM", "SIGINT"] as const)(
    "ends cleanly on %s with stdin still open",
    async (name) => {
      const proc = spawnRaw(["--workspace", workspace]);
      send(proc.child, initialize);
      await waitFor(() => proc.stdout().includes('"id":1'));
      proc.child.kill(name);
      const { code, signal } = await proc.exited;
      expect({ code, signal }).toEqual({ code: 0, signal: null });
      expect(proc.stderr()).not.toContain("no --workspace");
    },
  );

  it("answers invalid arguments with code 2 and a message on stderr, nothing on stdout", async () => {
    for (const args of [
      ["--bogus"],
      ["--transport", "http"],
      ["--workspace", join(workspace, "no")],
    ]) {
      const proc = spawnRaw(args);
      const { code } = await proc.exited;
      expect(code, args.join(" ")).toBe(2);
      expect(proc.stderr()).not.toBe("");
      expect(proc.stdout()).toBe("");
    }
  });
});
