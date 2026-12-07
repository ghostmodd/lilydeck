/**
 * Test harness: a `LilideckMcp` connected to the real protocol client.
 *
 * Two routes (14-mcp.md, "Критерии приёмки": tool tests go through a real client):
 * - `"memory"` (default): `InMemoryTransport` pair, legacy era, no HTTP context;
 * - `"http"`: the SDK's `createMcpHandler` served in memory through the client's `fetch`
 *   option, no sockets. Choose the era (`"legacy"` or `"modern"`), pass `authInfo` and
 *   request headers. Transport name is `"http"`.
 *
 * ```ts
 * const s = await connect({ hooks: { afterTool } }, { route: "http", era: "modern" });
 * const deck = expectOk(await s.call("deck_create", { title: "Q3" }));
 * const error = expectError(await s.call("deck_outline", { deckId: "nope" }), "mcp/deck-not-found");
 * await s.close();
 * ```
 *
 * `call` checks the result envelope on every success: the text block equals the
 * serialized `structuredContent`, and the client checks `structuredContent` against the
 * published `outputSchema` (the harness lists the tools once after connecting). `tools` replaces registry definitions by name (a
 * test-only `deck_apply`, for instance) through the internal seam `createMcpWithTools`.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  InMemoryTransport,
  createMcpHandler,
  type AuthInfo,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import { expect } from "vitest";
import { createMcpWithTools } from "../../src/create_mcp.ts";
import type { ToolFailure } from "../../src/errors.ts";
import type { ToolDefinition } from "../../src/tools/contract.ts";
import { TOOLS } from "../../src/tools/registry.ts";
import type { LilideckMcp, LilideckMcpOptions } from "../../src/types.ts";

export interface ConnectOptions {
  route?: "memory" | "http";
  /** HTTP route only. Default `"legacy"`. */
  era?: "legacy" | "modern";
  /** HTTP route only: token information handed to the server with every request. */
  authInfo?: AuthInfo;
  /** HTTP route only: extra request headers. */
  headers?: Record<string, string>;
  /** Definitions that replace the registry entries of the same name. */
  tools?: readonly ToolDefinition[];
  /**
   * Call `tools/list` once after connecting (default `true`), so that the client checks
   * every `structuredContent` against the published `outputSchema`. Its errors are
   * ignored; set `false` when a test counts `authenticate` calls.
   */
  listTools?: boolean;
}

export type CallOutcome =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test convenience
  | { ok: true; value: Record<string, any>; result: CallToolResult }
  | { ok: false; error: ToolFailure; result: CallToolResult };

export interface Session {
  mcp: LilideckMcp;
  client: Client;
  /** Calls a tool; tool errors come back as `{ ok: false }`, protocol errors throw. */
  call(
    name: string,
    args?: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<CallOutcome>;
  close(): Promise<void>;
}

/** The registry with `replacements` swapped in by name. */
export function toolsWith(replacements: readonly ToolDefinition[] = []): ToolDefinition[] {
  return TOOLS.map((tool) => replacements.find((r) => r.name === tool.name) ?? tool);
}

/** Parses a tool result: the JSON of the text block, success or `{ error }`. */
export function parseResult(result: CallToolResult): CallOutcome {
  const first = result.content[0];
  if (first?.type !== "text") throw new Error("The first content block is not text.");
  if (result.isError === true) {
    expect(result.content).toHaveLength(1);
    expect(result.structuredContent).toBeUndefined();
    return { ok: false, error: (JSON.parse(first.text) as { error: ToolFailure }).error, result };
  }
  if (result.structuredContent === undefined)
    return { ok: true, value: { text: first.text }, result };
  expect(first.text).toBe(JSON.stringify(result.structuredContent));
  return { ok: true, value: result.structuredContent as Record<string, unknown>, result };
}

export async function connect(
  options?: LilideckMcpOptions,
  how: ConnectOptions = {},
): Promise<Session> {
  const mcp = createMcpWithTools(options, toolsWith(how.tools));
  const client = new Client(
    { name: "lilideck-test", version: "1.0.0" },
    how.era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
  );
  let closeServer = async () => {};
  if (how.route === "http") {
    const handler = createMcpHandler(() => mcp.createServer({ transport: "http" }), {
      responseMode: "json",
      legacy: "stateless",
    });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: (url, init) => {
        const request = new Request(url, init);
        for (const [name, value] of Object.entries(how.headers ?? {}))
          request.headers.set(name, value);
        return handler.fetch(request, how.authInfo === undefined ? {} : { authInfo: how.authInfo });
      },
    });
    await client.connect(transport);
    closeServer = () => handler.close();
  } else {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = mcp.createServer({ transport: "memory" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    closeServer = () => server.close();
  }
  if (how.listTools !== false) await client.listTools().catch(() => undefined);
  return {
    mcp,
    client,
    async call(name, args = {}, callOptions = {}) {
      const result = (await client.callTool(
        { name, arguments: args },
        callOptions.signal === undefined ? {} : { signal: callOptions.signal },
      )) as CallToolResult;
      return parseResult(result);
    },
    async close() {
      await client.close();
      await closeServer();
    },
  };
}

/** The value of a successful call; fails the test otherwise. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test convenience
export function expectOk(outcome: CallOutcome): Record<string, any> {
  if (!outcome.ok) expect.fail(`Expected success, got ${JSON.stringify(outcome.error)}`);
  return outcome.value;
}

/** The failure of a call with the given code; fails the test otherwise. */
export function expectError(outcome: CallOutcome, code: string): ToolFailure {
  if (outcome.ok) expect.fail(`Expected ${code}, got success ${JSON.stringify(outcome.value)}`);
  expect(outcome.error.code, JSON.stringify(outcome.error)).toBe(code);
  return outcome.error;
}

/** Resolves when `check` holds; for observers that run after the response is sent. */
export async function eventually(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("Condition not met in time.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
