/**
 * Helpers for the HTTP tests: raw requests to a handler, and a real protocol client whose
 * `fetch` goes straight to `handler.fetch` (no sockets). Every response passing through
 * `clientFor` is checked for CORS headers.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { expect } from "vitest";
import type { HttpHandler } from "../../src/http/index.ts";
import { parseResult, type CallOutcome } from "../support/harness.ts";

export const JSON_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

export const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "raw", version: "1" },
  },
};

export const TOOLS_LIST = { jsonrpc: "2.0", id: 2, method: "tools/list" };

/** A `POST` with a JSON-RPC body (or a raw string) and extra headers. */
export function post(
  body: unknown,
  headers: Record<string, string> = {},
  url = "http://localhost/mcp",
): Request {
  return new Request(url, {
    method: "POST",
    headers: { ...JSON_HEADERS, "mcp-protocol-version": "2025-11-25", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Fails when a response carries any `Access-Control-*` header. */
export function expectNoCors(response: Response): void {
  const cors = [...response.headers.keys()].filter((name) => name.startsWith("access-control-"));
  expect(cors).toEqual([]);
}

export interface HttpClient {
  client: Client;
  transport: StreamableHTTPClientTransport;
  call(name: string, args?: Record<string, unknown>): Promise<CallOutcome>;
  close(): Promise<void>;
}

/** A connected protocol client over `handler.fetch`, in the legacy or modern era. */
export async function clientFor(
  handler: HttpHandler,
  options: { era?: "legacy" | "modern"; headers?: Record<string, string>; url?: string } = {},
): Promise<HttpClient> {
  const client = new Client(
    { name: "lilideck-http-test", version: "1.0.0" },
    options.era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(options.url ?? "http://localhost/mcp"),
    {
      fetch: async (url, init) => {
        const request = new Request(url, init);
        for (const [name, value] of Object.entries(options.headers ?? {})) {
          request.headers.set(name, value);
        }
        const response = await handler.fetch(request);
        expectNoCors(response);
        return response;
      },
    },
  );
  await client.connect(transport);
  return {
    client,
    transport,
    async call(name, args = {}) {
      return parseResult((await client.callTool({ name, arguments: args })) as CallToolResult);
    },
    close: () => client.close(),
  };
}
