/**
 * 14-mcp.md, "Командная строка" and "HTTP": `runCli` with `--transport http` and the real
 * `serveHttp` (no mock, unlike `cli.test.ts`). The URL comes from the "listening on" line
 * of the log; a real client lists tools and creates a deck over the socket; the injected
 * abort signal stops the server like SIGINT and the exit code is 0. Port 0: no fixed port.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/node/cli.ts";
import { eventually } from "../support/harness.ts";

describe.each(["legacy", "modern"] as const)("runCli over real HTTP, %s era", (era) => {
  it("serves a client on a free port and exits with 0 when the signal aborts", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const stop = new AbortController();
    const exit = runCli(["--transport", "http", "--allow-anonymous", "--port", "0"], {
      stdout: (text) => void stdout.push(text),
      stderr: (text) => void stderr.push(text),
      signal: stop.signal,
    });
    await eventually(() => stderr.some((line) => line.includes("listening on")));
    const url = /listening on (http:\/\/\S+)/.exec(stderr.join(""))?.[1];
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(url).not.toContain(":0/");

    const client = new Client(
      { name: "lilideck-cli-http", version: "1.0.0" },
      era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
    );
    await client.connect(new StreamableHTTPClientTransport(new URL(url!)));
    try {
      expect(client.getProtocolEra()).toBe(era);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(14);
      const result = await client.callTool({
        name: "deck_create",
        arguments: { title: "Over HTTP" },
      });
      expect(result.isError ?? false).toBe(false);
      expect(result.structuredContent).toMatchObject({ revision: 1, slideCount: 0 });
    } finally {
      await client.close();
    }

    stop.abort();
    expect(await exit).toBe(0);
    expect(stdout).toEqual([]);
  });
});

describe("the log of runCli", () => {
  it("carries the exception text next to the errorId of an mcp/internal", async () => {
    const data = await mkdtemp(join(tmpdir(), "lilideck-cli-log-"));
    const stderr: string[] = [];
    const stop = new AbortController();
    const exit = runCli(
      ["--transport", "http", "--allow-anonymous", "--port", "0", "--data", data],
      { stdout: () => undefined, stderr: (text) => void stderr.push(text), signal: stop.signal },
    );
    try {
      await eventually(() => stderr.some((line) => line.includes("listening on")));
      const url = /listening on (http:\/\/\S+)/.exec(stderr.join(""))?.[1];
      const client = new Client({ name: "lilideck-cli-log", version: "1.0.0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(url!)));
      try {
        const created = await client.callTool({ name: "deck_create", arguments: {} });
        const deckId = (created.structuredContent as { deckId: string }).deckId;
        // A broken deck file is a store failure: mcp/internal, the text only in the log.
        await writeFile(join(data, deckId, "deck.1.json"), "{ broken");
        const failed = await client.callTool({ name: "deck_outline", arguments: { deckId } });
        expect(failed.isError).toBe(true);
        const text = (failed.content as { type: string; text: string }[])[0]?.text ?? "";
        const errorId = (JSON.parse(text) as { error: { code: string; errorId: string } }).error;
        expect(errorId.code).toBe("mcp/internal");
        expect(text).not.toContain("Corrupted");
        const line = stderr
          .join("")
          .split("\n")
          .find((entry) => entry.includes(errorId.errorId));
        expect(line).toBeDefined();
        expect(line).toContain("Corrupted file in the deck store");
        expect(line).toMatch(/"name":"Error"/);
      } finally {
        await client.close();
      }
    } finally {
      stop.abort();
      await exit;
      await rm(data, { recursive: true, force: true });
    }
  });
});
