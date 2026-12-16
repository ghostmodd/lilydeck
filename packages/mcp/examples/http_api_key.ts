/**
 * An MCP server over HTTP where the caller is identified by an `x-api-key` header.
 *
 * Run (Node 22.18 or newer runs TypeScript directly; the package must be installed):
 *
 *   LILYDECK_API_KEYS=alice=<secret>,bob=<secret> node http_api_key.ts
 *
 * The server never decides who a caller is: `authenticate` does. It runs on every
 * `tools/list` and `tools/call`, so a revoked key stops working on the next request.
 * `authorize` is not given, so the default `ownerPolicy()` applies: a deck is visible only
 * to the principal that created it. Listening on loopback; put TLS in front of it (a
 * reverse proxy) before exposing it, and list the public host name in `allowedHosts`.
 */
import { createHash } from "node:crypto";
import { createLilydeckMcp, type Authenticate, type Principal } from "lilydeck-mcp";
import { serveHttp } from "lilydeck-mcp/node";

const digest = (key: string): string => createHash("sha256").update(key).digest("hex");

/** `keys` maps a principal id to its API key. Only digests of the keys are kept. */
export function createApiKeyAuthenticate(keys: Readonly<Record<string, string>>): Authenticate {
  const principals = new Map<string, Principal>(
    Object.entries(keys).map(([id, key]) => [digest(key), { id }]),
  );
  return ({ headers }) => {
    const key = headers?.["x-api-key"]; // header names are lower case
    // `null`: not recognised. The caller gets `mcp/unauthenticated`; no callback runs.
    return key === undefined ? null : (principals.get(digest(key)) ?? null);
  };
}

async function main(): Promise<void> {
  const keys = Object.fromEntries(
    (process.env.LILYDECK_API_KEYS ?? "").split(",").flatMap((pair) => {
      const [id, key] = pair.split("=");
      return id && key ? [[id, key] as const] : [];
    }),
  );
  if (Object.keys(keys).length === 0) throw new Error("Set LILYDECK_API_KEYS=id=key[,id=key].");

  const mcp = createLilydeckMcp({ auth: { authenticate: createApiKeyAuthenticate(keys) } });
  const server = await serveHttp(mcp, { host: "127.0.0.1", port: 3000 });
  process.stderr.write(`listening on ${server.url}\n`);
  const stop = () => void server.close().then(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (import.meta.main) await main();
