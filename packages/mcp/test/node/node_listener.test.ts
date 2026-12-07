/**
 * 14-mcp.md, "HTTP" → `createNodeListener` and "Критерии приёмки" → "Транспорты": the bridge
 * `serveHttp` uses serves a `node:http` server the host created (port 0), survives a chunked
 * body over the limit sent to the end, answers a body read before it with a `500` that reaches
 * `onError`, and requests in both eras are served with a frozen
 * `console` (in a child process, so the frozen global cannot reach other tests).
 */
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { createLilideckMcp } from "../../src/create_mcp.ts";
import { createHttpHandler, type HttpHandler } from "../../src/http/index.ts";
import { createNodeListener } from "../../src/node/index.ts";
import type { ErrorEvent } from "../../src/types.ts";
import { expectOk, parseResult } from "../support/harness.ts";

const LIST = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

let server: Server | undefined;
let handler: HttpHandler | undefined;
afterEach(async () => {
  await handler?.close();
  handler = undefined;
  server?.closeAllConnections();
  await new Promise<void>((resolve) =>
    server === undefined ? resolve() : server.close(() => resolve()),
  );
  server = undefined;
});

/** A host-made server over `createNodeListener`; resolves with the endpoint URL. */
async function hostServer(maxRequestBytes?: number): Promise<URL> {
  handler = createHttpHandler(createLilideckMcp(), {
    allowedHosts: ["localhost", "127.0.0.1"],
    allowAnonymous: true,
    ...(maxRequestBytes === undefined ? {} : { maxRequestBytes }),
  });
  server = createServer(createNodeListener(handler));
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
}

describe("createNodeListener", () => {
  it("refuses anything but a handler", () => {
    expect(() => createNodeListener({} as HttpHandler)).toThrow(TypeError);
    expect(() => createNodeListener(null as never)).toThrow(TypeError);
  });

  it.each(["legacy", "modern"] as const)(
    "serves a client session on a host-made server (%s era)",
    async (era) => {
      const url = await hostServer();
      const client = new Client(
        { name: "listener-test", version: "1.0.0" },
        era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
      );
      await client.connect(new StreamableHTTPClientTransport(url));
      try {
        expect((await client.listTools()).tools).toHaveLength(12);
        const call = async (name: string, args: Record<string, unknown>) =>
          parseResult((await client.callTool({ name, arguments: args })) as CallToolResult);
        const deck = expectOk(await call("deck_create", { title: "Listener" }));
        expect(expectOk(await call("deck_outline", { deckId: deck.deckId })).title).toBe(
          "Listener",
        );
      } finally {
        await client.close();
      }
    },
  );

  it("a chunked body over the limit sent to the end is 413 and the process survives", async () => {
    const crashes: unknown[] = [];
    const record = (error: unknown) => void crashes.push(error);
    process.on("uncaughtException", record);
    process.on("unhandledRejection", record);
    try {
      const url = await hostServer(100_000);
      let left = 64; // 1 MiB in 16 KiB chunks, no Content-Length
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (left-- === 0) controller.close();
          else controller.enqueue(new Uint8Array(16 * 1024).fill(32));
        },
      });
      const refused = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit);
      expect(refused.status).toBe(413);
      await refused.text();
      const listed = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: LIST,
      });
      expect(listed.status).toBe(200);
      expect((await listed.json()).result.tools).toHaveLength(12);
      await new Promise((resolve) => setImmediate(resolve));
      expect(crashes).toEqual([]);
    } finally {
      process.off("uncaughtException", record);
      process.off("unhandledRejection", record);
    }
  });

  it("a request whose body was read before the bridge gets a 500 at once and reaches onError", async () => {
    const errors: ErrorEvent[] = [];
    handler = createHttpHandler(
      createLilideckMcp({
        logger: { debug() {}, info() {}, warn() {}, error() {} },
        hooks: { onError: (event) => void errors.push(event) },
      }),
      { allowedHosts: ["localhost", "127.0.0.1"], allowAnonymous: true },
    );
    const listener = createNodeListener(handler);
    // A body parser in front of the bridge: the body is read to the end first.
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        (req as { body?: unknown }).body = JSON.parse(Buffer.concat(chunks).toString());
        listener(req, res);
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: LIST,
      signal: AbortSignal.timeout(2000),
    });
    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: { data: { code: string; errorId: string } } };
    expect(body.error.data.code).toBe("mcp/internal");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.errorId).toBe(body.error.data.errorId);
    expect(String(errors[0]?.error)).toContain("before body parsers");
  });
});

describe("a frozen console", () => {
  it("does not break serving requests in either era, through fetch or the listener", async () => {
    const child = fileURLToPath(new URL("./frozen_console_child.ts", import.meta.url));
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", child],
      { timeout: 15_000 },
    );
    const report = JSON.parse(stdout) as {
      frozen: boolean;
      results: Record<string, string>;
      errors: string[];
    };
    expect(report.frozen).toBe(true);
    expect(report.results).toEqual({
      "legacy/fetch": "2025-11-25 tools=12 isError=false",
      "legacy/socket": "2025-11-25 tools=12 isError=false",
      "modern/fetch": "2026-07-28 tools=12 isError=false",
      "modern/socket": "2026-07-28 tools=12 isError=false",
    });
    expect(report.errors).toEqual([]);
    // The SDK's warning about the JSON response mode is never printed.
    expect(stderr).not.toContain("responseMode");
  });
});
