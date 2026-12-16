/**
 * 14-mcp.md, "HTTP": a full client session through the handler in both protocol eras,
 * stateless, with request headers reaching `authenticate` (API-key style) and
 * `transport: "http"`.
 */
import { ProtocolError } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { createLilideckMcp } from "../../src/create_mcp.ts";
import { createHttpHandler, type HttpHandler } from "../../src/http/index.ts";
import type { AuthRequest, ToolResultEvent } from "../../src/types.ts";
import { expectError, expectOk } from "../support/harness.ts";
import { clientFor, expectNoCors, type HttpClient } from "./support.ts";

let handler: HttpHandler | undefined;
const clients: HttpClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await handler?.close();
  handler = undefined;
});

const ERAS = ["legacy", "modern"] as const;

/** API-key authentication: the key in `x-api-key` names the subject. */
function apiKeyMcp(seen: AuthRequest[] = [], events: ToolResultEvent[] = []) {
  const keys: Record<string, string> = { "key-alice": "alice", "key-bob": "bob" };
  return createLilideckMcp({
    auth: {
      authenticate: (request) => {
        seen.push(request);
        const id = keys[request.headers?.["x-api-key"] ?? ""];
        return id === undefined ? null : { id };
      },
    },
    hooks: { afterTool: (event) => void events.push(event) },
  });
}

async function connect(era: (typeof ERAS)[number], key?: string): Promise<HttpClient> {
  const client = await clientFor(handler!, {
    era,
    ...(key === undefined ? {} : { headers: { "X-Api-Key": key } }),
  });
  clients.push(client);
  return client;
}

describe.each(ERAS)("%s era", (era) => {
  it("a full session works without a session id", async () => {
    const seen: AuthRequest[] = [];
    handler = createHttpHandler(apiKeyMcp(seen), { allowedHosts: ["localhost"] });
    const c = await connect(era, "key-alice");
    expect(c.transport.sessionId).toBeUndefined();
    expect(c.client.getNegotiatedProtocolVersion()).toBe(
      era === "modern" ? "2026-07-28" : "2025-11-25",
    );

    const listed = await c.client.listTools();
    expect(listed.tools).toHaveLength(14);
    const created = expectOk(await c.call("deck_create", { title: "Q3" }));
    expect(created.revision).toBe(1);
    const outline = expectOk(await c.call("deck_outline", { deckId: created.deckId }));
    expect(outline).toMatchObject({ deckId: created.deckId, revision: 1, title: "Q3" });

    expect(seen.length).toBeGreaterThanOrEqual(3);
    for (const request of seen) {
      expect(request.transport).toBe("http");
      expect(request.headers?.["x-api-key"]).toBe("key-alice");
      expect(request.authInfo).toBeUndefined();
    }
  });

  it("a wrong key: the tool call is mcp/unauthenticated, tools/list a protocol error", async () => {
    const events: ToolResultEvent[] = [];
    handler = createHttpHandler(apiKeyMcp([], events), { allowedHosts: ["localhost"] });
    const c = await connect(era, "key-mallory");
    expectError(await c.call("deck_create", {}), "mcp/unauthenticated");
    expect(events.at(-1)?.request.transport).toBe("http");
    const listed = await c.client.listTools().catch((error: unknown) => error);
    expect(listed).toBeInstanceOf(ProtocolError);
    expect(listed).toMatchObject({ code: -32600, data: { code: "mcp/unauthenticated" } });
  });

  it("subjects from different keys do not see each other's decks", async () => {
    handler = createHttpHandler(apiKeyMcp(), { allowedHosts: ["localhost"] });
    const alice = await connect(era, "key-alice");
    const bob = await connect(era, "key-bob");
    const deck = expectOk(await alice.call("deck_create", {}));
    expectError(await bob.call("deck_outline", { deckId: deck.deckId }), "mcp/forbidden");
    expectOk(await alice.call("deck_outline", { deckId: deck.deckId }));
  });
});

describe("anonymous", () => {
  it("allowAnonymous serves the anonymous subject", async () => {
    handler = createHttpHandler(createLilideckMcp(), {
      allowedHosts: ["localhost"],
      allowAnonymous: true,
    });
    const c = await connect("modern");
    const deck = expectOk(await c.call("deck_create", {}));
    expectOk(await c.call("deck_outline", { deckId: deck.deckId }));
  });

  it("subscriptions/listen gets a JSON error, not a stream", async () => {
    handler = createHttpHandler(createLilideckMcp(), {
      allowedHosts: ["localhost"],
      allowAnonymous: true,
    });
    const c = await connect("modern");
    expect(c.client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
    const response = await handler.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 7,
          method: "subscriptions/listen",
          params: {
            notifications: {},
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "raw", version: "1" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      }),
    );
    expectNoCors(response);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toMatchObject({ id: 7, error: { code: -32601 } });
  });

  it("a tools/call built by hand in the 2026 era is answered with JSON, not a stream, also for an error", async () => {
    handler = createHttpHandler(createLilideckMcp(), {
      allowedHosts: ["localhost"],
      allowAnonymous: true,
    });
    // The envelope and headers the SDK client sends in the 2026-07-28 era.
    const call = (id: number, name: string, args: Record<string, unknown>) =>
      handler!.fetch(
        new Request("http://localhost/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2026-07-28",
            "mcp-method": "tools/call",
            "mcp-name": name,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: {
              name,
              arguments: args,
              _meta: {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientInfo": { name: "raw", version: "1" },
                "io.modelcontextprotocol/clientCapabilities": {},
              },
            },
          }),
        }),
      );
    const created = await call(1, "deck_create", { title: "Raw" });
    expect(created.status).toBe(200);
    expect(created.headers.get("content-type")).toContain("application/json");
    expect(created.headers.get("content-type")).not.toContain("text/event-stream");
    const ok = (await created.json()) as { id: number; result: { isError?: boolean } };
    expect(ok.id).toBe(1);
    expect(ok.result.isError).not.toBe(true);

    const failed = await call(2, "deck_outline", { deckId: "d_AAAAAAAAAAAAAAAA" });
    expect(failed.status).toBe(200);
    expect(failed.headers.get("content-type")).toContain("application/json");
    expect(failed.headers.get("content-type")).not.toContain("text/event-stream");
    const error = (await failed.json()) as {
      id: number;
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(error.id).toBe(2);
    expect(error.result.isError).toBe(true);
    expect(JSON.parse(error.result.content[0]!.text)).toMatchObject({
      error: { code: "mcp/forbidden" },
    });
  });
});
