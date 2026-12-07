/**
 * Run by `node_listener.test.ts` in a child process (Node strips the types): freezes the
 * global `console` and then serves real client sessions in both protocol eras, through
 * `handler.fetch` and through `createNodeListener` on a host-made `node:http` server. Prints
 * one JSON line with what each session saw. Freezing `console` cannot leak into other tests
 * from here.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createLilideckMcp } from "../../src/create_mcp.ts";
import { createHttpHandler } from "../../src/http/index.ts";
import { createNodeListener } from "../../src/node/serve_http.ts";

const errors: string[] = [];
const mcp = createLilideckMcp({
  hooks: { onError: (event) => void errors.push(String(event.error)) },
});
const handler = createHttpHandler(mcp, {
  allowedHosts: ["localhost", "127.0.0.1"],
  allowAnonymous: true,
});
const server = createServer(createNodeListener(handler));
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const socketUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;

Object.freeze(console);

async function session(era: "legacy" | "modern", via: "fetch" | "socket"): Promise<string> {
  const client = new Client(
    { name: "frozen-console", version: "1.0.0" },
    era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(via === "socket" ? socketUrl : "http://localhost/mcp"),
    via === "socket" ? {} : { fetch: (url, init) => handler.fetch(new Request(url, init)) },
  );
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools.length;
    const created = await client.callTool({ name: "deck_create", arguments: { title: "Frozen" } });
    return `${client.getNegotiatedProtocolVersion()} tools=${tools} isError=${created.isError === true}`;
  } catch (error) {
    return `failed: ${String(error)}`;
  } finally {
    await client.close();
  }
}

const results: Record<string, string> = {};
for (const era of ["legacy", "modern"] as const) {
  for (const via of ["fetch", "socket"] as const)
    results[`${era}/${via}`] = await session(era, via);
}
await handler.close();
server.closeAllConnections();
await new Promise<void>((resolve) => server.close(() => resolve()));
process.stdout.write(`${JSON.stringify({ frozen: Object.isFrozen(console), results, errors })}\n`);
