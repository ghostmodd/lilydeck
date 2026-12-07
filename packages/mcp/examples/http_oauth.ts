/**
 * An MCP server over HTTP as an OAuth 2.1 resource server.
 *
 * The server only checks tokens that another server issued. `verifier` turns the bearer
 * token into `AuthInfo`; the HTTP layer then requires, before any tool runs:
 *
 *   - `expiresAt` (seconds since the epoch): a token without it is refused with 401;
 *   - `resource`: the URL of this server, equal to `metadata.resourceServerUrl`; a token
 *     without it, or issued for another resource, is refused with 401;
 *   - every scope of `requiredScopes` in `scopes`: otherwise 403.
 *
 * `authenticate` then maps the checked `authInfo` to a principal, and `authorize` decides
 * per call. The path of `resourceServerUrl` must equal the endpoint path (`/mcp`).
 */
import {
  createLilideckMcp,
  ownerPolicy,
  type AccessRequest,
  type Action,
  type Authenticate,
  type Authorize,
} from "lilideck-mcp";
import { OAuthError, OAuthErrorCode, type OAuthTokenVerifier } from "lilideck-mcp/http";
import { serveHttp } from "lilideck-mcp/node";

export const RESOURCE = new URL("https://mcp.example.com/mcp");

/** What a real host gets from its identity provider (introspection, or a verified JWT). */
interface Claims {
  sub: string;
  iss: string;
  clientId: string;
  scopes: string[];
  exp: number;
}

// A stub of the identity provider: one known token.
const KNOWN_TOKENS = new Map<string, Claims>([
  [
    "demo-token",
    {
      sub: "alice",
      iss: "https://auth.example.com",
      clientId: "agent-app",
      scopes: ["decks:read", "decks:write"],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
  ],
]);

export const verifier: OAuthTokenVerifier = {
  async verifyAccessToken(token) {
    const claims = KNOWN_TOKENS.get(token);
    // An unknown or expired token is an `InvalidToken` error: the client gets 401. Any other
    // exception is a 500 and is reported to `hooks.onError`.
    if (claims === undefined) {
      throw new OAuthError(OAuthErrorCode.InvalidToken, "Unknown token.");
    }
    return {
      token,
      clientId: claims.clientId,
      scopes: claims.scopes,
      expiresAt: claims.exp, // MUST be set
      resource: RESOURCE, // MUST be set and equal to `metadata.resourceServerUrl`
      extra: { sub: claims.sub, iss: claims.iss },
    };
  },
};

/** A principal is a user of the identity provider, not an OAuth client of it. */
export const authenticate: Authenticate = ({ authInfo }) => {
  const sub = authInfo?.extra?.["sub"];
  const iss = authInfo?.extra?.["iss"];
  if (authInfo === undefined || typeof sub !== "string" || typeof iss !== "string") return null;
  // The id is stable and unique across issuers: it becomes `DeckMeta.owner`.
  return { id: `${iss}|${sub}`, scopes: authInfo.scopes };
};

const READ_ACTIONS: ReadonlySet<Action> = new Set(["info:read", "deck:list", "deck:read"]);
const owner = ownerPolicy();

/** A token without `decks:write` may only read; everything else is the default owner policy. */
export const authorize: Authorize = (request: AccessRequest) => {
  const canWrite = request.principal.scopes?.includes("decks:write") === true;
  if (!canWrite && !READ_ACTIONS.has(request.action)) {
    // `reason` reaches the agent in the message of `mcp/forbidden`.
    return { allow: false, reason: "This token is read-only." };
  }
  return owner(request);
};

async function main(): Promise<void> {
  const mcp = createLilideckMcp({ auth: { authenticate, authorize } });
  const server = await serveHttp(mcp, {
    // The proxy that terminates TLS forwards the public Host header.
    host: "127.0.0.1",
    port: 8080,
    allowedHosts: ["mcp.example.com"],
    oauth: {
      verifier,
      requiredScopes: ["decks:read"],
      metadata: {
        resourceServerUrl: RESOURCE,
        scopesSupported: ["decks:read", "decks:write"],
        resourceName: "lilideck",
        oauthMetadata: {
          issuer: "https://auth.example.com",
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          response_types_supported: ["code"],
        },
      },
    },
  });
  process.stderr.write(`listening on ${server.url}\n`);
  const stop = () => void server.close().then(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (import.meta.main) await main();
