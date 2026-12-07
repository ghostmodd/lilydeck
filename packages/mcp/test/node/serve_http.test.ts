/**
 * 14-mcp.md, "HTTP" → `serveHttp`, on real sockets (`port: 0`): loopback by default with
 * the default allowed hosts, `TypeError` for another address without `allowedHosts`, a
 * real client session in both eras, `close()` releasing the port, and a client that
 * disconnects mid-request aborting the call (`afterTool` sees `mcp/cancelled`). No request
 * and no server event may end the process.
 */
import type * as Http from "node:http";
import { request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { connect, createServer as createNetServer } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLilideckMcp } from "../../src/create_mcp.ts";
import { serveHttp } from "../../src/node/serve_http.ts";
import type { ToolResultEvent } from "../../src/types.ts";
import { eventually, expectOk, parseResult } from "../support/harness.ts";

/** Every `node:http` server created in this file, to reach the one inside `serveHttp`. */
const httpServers = vi.hoisted(() => [] as Server[]);
vi.mock("node:http", async (original) => {
  const http = await original<typeof Http>();
  return {
    ...http,
    createServer: (...args: Parameters<typeof http.createServer>) => {
      const server = http.createServer(...args);
      httpServers.push(server);
      return server;
    },
  };
});

let served: { url: string; close(): Promise<void> } | undefined;
afterEach(async () => {
  await served?.close();
  served = undefined;
});

/** A raw request with full control over the headers; resolves with status and body. */
function raw(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: IncomingMessage["headers"]; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: options.method ?? "POST", headers: options.headers });
    req.on("response", (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

const LIST = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
const JSON_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2025-11-25",
};

describe("defaults", () => {
  it("listens on loopback and answers the default allowed hosts only", async () => {
    served = await serveHttp(createLilideckMcp(), { port: 0, allowAnonymous: true });
    const url = new URL(served.url);
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.pathname).toBe("/mcp");
    expect(Number(url.port)).toBeGreaterThan(0);
    for (const host of ["localhost", "127.0.0.1", "[::1]", "LOCALHOST"]) {
      const answer = await raw(served.url, {
        headers: { ...JSON_HEADERS, host: `${host}:${url.port}` },
        body: LIST,
      });
      expect(answer.status, host).toBe(200);
      expect(JSON.parse(answer.body).result.tools).toHaveLength(12);
    }
    const foreign = await raw(served.url, {
      headers: { ...JSON_HEADERS, host: `evil.example:${url.port}` },
      body: LIST,
    });
    expect(foreign.status).toBe(403);
    const options = await raw(served.url, {
      method: "OPTIONS",
      headers: { origin: "http://localhost" },
    });
    expect(options.status).toBe(405);
    expect(options.headers.allow).toBe("POST");
    expect(Object.keys(options.headers).filter((h) => h.startsWith("access-control-"))).toEqual([]);
  });

  it("another host without allowedHosts is a TypeError; with it the server starts", async () => {
    const mcp = createLilideckMcp();
    await expect(
      serveHttp(mcp, { host: "0.0.0.0", port: 0, allowAnonymous: true }),
    ).rejects.toThrow(TypeError);
    await expect(serveHttp(mcp, { port: 0 })).rejects.toThrow(/authenticate/);
    await expect(serveHttp(mcp, { port: -1, allowAnonymous: true })).rejects.toThrow(TypeError);
    await expect(
      serveHttp(mcp, { port: 0, allowAnonymous: true, extra: 1 } as never),
    ).rejects.toThrow(/unknown option/);
    served = await serveHttp(mcp, {
      host: "0.0.0.0",
      port: 0,
      allowAnonymous: true,
      allowedHosts: ["127.0.0.1"],
    });
    const port = new URL(served.url).port;
    const answer = await raw(`http://127.0.0.1:${port}/mcp`, { headers: JSON_HEADERS, body: LIST });
    expect(answer.status).toBe(200);
  });
});

describe("sessions over sockets", () => {
  it.each(["legacy", "modern"] as const)("a real client session works (%s era)", async (era) => {
    served = await serveHttp(createLilideckMcp(), { port: 0, allowAnonymous: true });
    const client = new Client(
      { name: "socket-test", version: "1.0.0" },
      era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
    );
    await client.connect(new StreamableHTTPClientTransport(new URL(served.url)));
    try {
      expect((await client.listTools()).tools).toHaveLength(12);
      const call = async (name: string, args: Record<string, unknown>) =>
        parseResult((await client.callTool({ name, arguments: args })) as CallToolResult);
      const deck = expectOk(await call("deck_create", { title: "Socket" }));
      const outline = expectOk(await call("deck_outline", { deckId: deck.deckId }));
      expect(outline.title).toBe("Socket");
    } finally {
      await client.close();
    }
  });
});

describe("bodies over sockets", () => {
  it("a body over the limit is 413 and reaches a client that is still sending", async () => {
    served = await serveHttp(createLilideckMcp(), {
      port: 0,
      allowAnonymous: true,
      maxRequestBytes: 100_000,
    });
    let left = 200; // 3.2 MiB in 16 KiB chunks, no Content-Length
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (left-- === 0) controller.close();
        else controller.enqueue(new Uint8Array(16 * 1024).fill(32));
      },
    });
    const streamed = await fetch(served.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      duplex: "half",
    } as RequestInit);
    expect(streamed.status).toBe(413);
    await streamed.text();
    const declared = await fetch(served.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "x".repeat(200_000),
    });
    expect(declared.status).toBe(413);
    await declared.text();
    // The connection is still usable afterwards.
    expect((await raw(served.url, { headers: JSON_HEADERS, body: LIST })).status).toBe(200);
  });

  it("a chunked body over the limit sent to the end is 413 and does not crash the process", async () => {
    const crashes: unknown[] = [];
    const record = (error: unknown) => void crashes.push(error);
    process.on("uncaughtException", record);
    process.on("unhandledRejection", record);
    try {
      served = await serveHttp(createLilideckMcp(), {
        port: 0,
        allowAnonymous: true,
        maxRequestBytes: 100_000,
      });
      const url = new URL(served.url);
      const chunk = "x".repeat(16 * 1024);
      // ~1 MiB in chunks without Content-Length, sent to the end, then a second request on
      // the same connection: its answer proves the server has read the whole first body.
      const answers = await new Promise<string>((resolve, reject) => {
        const socket = connect(Number(url.port), url.hostname);
        let data = "";
        socket.setEncoding("utf8");
        socket.on("data", (text: string) => {
          data += text;
          if ((data.match(/HTTP\/1\.1 /g) ?? []).length === 2 && data.includes('"tools"')) {
            socket.end();
          }
        });
        socket.on("close", () => resolve(data));
        socket.on("error", reject);
        // Bounded: without the second answer the test fails instead of timing out.
        setTimeout(() => socket.destroy(), 5000).unref();
        socket.write(
          `POST /mcp HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n` +
            `Transfer-Encoding: chunked\r\n\r\n`,
        );
        for (let i = 0; i < 64; i++) socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`);
        socket.write("0\r\n\r\n");
        socket.write(
          `POST /mcp HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n` +
            `Accept: application/json, text/event-stream\r\nMCP-Protocol-Version: 2025-11-25\r\n` +
            `Content-Length: ${Buffer.byteLength(LIST)}\r\n\r\n${LIST}`,
        );
      });
      expect(answers.startsWith("HTTP/1.1 413 ")).toBe(true);
      expect(answers).toMatch(/HTTP\/1\.1 200 [^]*"tools"/);
      await new Promise((resolve) => setImmediate(resolve));
      // The server is alive and serves the next connection too.
      expect((await raw(served.url, { headers: JSON_HEADERS, body: LIST })).status).toBe(200);
      expect(crashes).toEqual([]);
    } finally {
      process.off("uncaughtException", record);
      process.off("unhandledRejection", record);
    }
  });
});

// CONNECT never reaches the handler (Node closes the connection without a `connect`
// listener) and Node's parser answers TRACK with 400 itself; TRACE does reach it.
describe("methods the Fetch API cannot represent", () => {
  it("TRACE is 405 with Allow: POST, after the Host check", async () => {
    const method = "TRACE";
    const onError = vi.fn();
    served = await serveHttp(createLilideckMcp({ hooks: { onError } }), {
      port: 0,
      allowAnonymous: true,
    });
    const refused = await raw(served.url, { method, headers: JSON_HEADERS });
    expect(refused.status).toBe(405);
    expect(refused.headers.allow).toBe("POST");
    const port = new URL(served.url).port;
    const foreign = await raw(served.url, {
      method,
      headers: { ...JSON_HEADERS, host: `evil.example:${port}` },
    });
    expect(foreign.status).toBe(403);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("server events", () => {
  it("an error event of the listening server is reported, not thrown", async () => {
    const onError = vi.fn();
    served = await serveHttp(createLilideckMcp({ hooks: { onError } }), {
      port: 0,
      allowAnonymous: true,
    });
    const server = httpServers.at(-1)!;
    const failure = Object.assign(new Error("accept EMFILE"), { code: "EMFILE" });
    expect(() => server.emit("error", failure)).not.toThrow();
    await eventually(() => onError.mock.calls.length > 0, 2000);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ error: failure });
    expect((await raw(served.url, { headers: JSON_HEADERS, body: LIST })).status).toBe(200);
  });
});

describe("close", () => {
  it("resolves and releases the port", async () => {
    const server = await serveHttp(createLilideckMcp(), { port: 0, allowAnonymous: true });
    const port = Number(new URL(server.url).port);
    expect((await raw(server.url, { headers: JSON_HEADERS, body: LIST })).status).toBe(200);
    await server.close();
    await server.close();
    await expect(raw(server.url, { headers: JSON_HEADERS, body: LIST })).rejects.toThrow();
    const probe = createNetServer();
    await new Promise<void>((resolve, reject) => {
      probe.once("error", reject);
      probe.listen(port, "127.0.0.1", () => resolve());
    });
    await new Promise<void>((resolve) => probe.close(() => resolve()));
  });
});

describe("client disconnect", () => {
  /** A tools/call as each era's client sends it. */
  const CALLS = {
    legacy: {
      headers: JSON_HEADERS,
      body: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "template_describe", arguments: {} },
      },
    },
    modern: {
      headers: {
        ...JSON_HEADERS,
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "template_describe",
      },
      body: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "template_describe",
          arguments: {},
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { name: "raw", version: "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
    },
  };

  it.each(["legacy", "modern"] as const)(
    "aborts the request signal: afterTool sees mcp/cancelled (%s era)",
    async (era) => {
      const events: ToolResultEvent[] = [];
      let entered!: () => void;
      const inHook = new Promise<void>((resolve) => (entered = resolve));
      const mcp = createLilideckMcp({
        hooks: {
          async beforeTool(event) {
            entered();
            // Waits until the request is aborted (bounded, so a failure cannot hang the test).
            await new Promise<void>((resolve) => {
              event.context.signal.addEventListener("abort", () => resolve(), { once: true });
              setTimeout(resolve, 5000);
            });
          },
          afterTool: (event) => void events.push(event),
        },
      });
      served = await serveHttp(mcp, { port: 0, allowAnonymous: true });
      const req = httpRequest(served.url, { method: "POST", headers: CALLS[era].headers });
      req.on("error", () => {});
      req.end(JSON.stringify(CALLS[era].body));
      await inHook;
      const started = Date.now();
      req.destroy();
      await eventually(() => events.length > 0, 4000);
      expect(Date.now() - started).toBeLessThan(4000);
      const outcome = events[0]?.outcome;
      expect(outcome?.ok).toBe(false);
      expect(outcome?.ok === false && outcome.error.code).toBe("mcp/cancelled");
      expect(events[0]?.request.transport).toBe("http");
    },
  );
});
