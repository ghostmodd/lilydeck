/**
 * 14-mcp.md, "HTTP" → "OAuth" and "Критерии приёмки" → "Транспорты": the bearer token is
 * checked by the SDK helpers before the protocol server sees the request; the RFC 9728
 * document needs no token; accepted token information reaches `authenticate` and nothing
 * else.
 */
import {
  OAuthError,
  OAuthErrorCode,
  type AuthInfo,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLilydeckMcp } from "../../src/create_mcp.ts";
import { createHttpHandler, type HttpHandler } from "../../src/http/index.ts";
import type { AuthRequest, LilydeckMcpOptions } from "../../src/types.ts";
import { expectError, expectOk } from "../support/harness.ts";
import { TOOLS_LIST, clientFor, expectNoCors, post, type HttpClient } from "./support.ts";

const ENDPOINT = "https://mcp.example.com/mcp";
const RESOURCE = new URL(ENDPOINT);
const METADATA_URL = "https://mcp.example.com/.well-known/oauth-protected-resource/mcp";
const hour = () => Math.floor(Date.now() / 1000) + 3600;

const token = (overrides: Partial<AuthInfo> = {}): AuthInfo => ({
  token: "",
  clientId: "agent-app",
  scopes: ["decks"],
  expiresAt: hour(),
  resource: RESOURCE,
  extra: { sub: "alice" },
  ...overrides,
});

/** Tokens the test authorization server knows; the secret is the token string itself. */
const TOKENS: Record<string, () => AuthInfo> = {
  "tok-alice-secret": () => token(),
  "tok-bob-secret": () => token({ extra: { sub: "bob" } }),
  "tok-no-expiry": () => {
    const { expiresAt: _drop, ...rest } = token();
    return rest;
  },
  "tok-expired": () => token({ expiresAt: Math.floor(Date.now() / 1000) - 10 }),
  "tok-other-resource": () => token({ resource: new URL("https://other.example.com/mcp") }),
  "tok-no-resource": () => {
    const { resource: _drop, ...rest } = token();
    return rest;
  },
  "tok-no-scope": () => token({ scopes: ["profile"] }),
};

const verifier: OAuthTokenVerifier = {
  async verifyAccessToken(value) {
    if (value === "tok-crash") throw new Error("token store down at /srv/secret");
    const make = TOKENS[value];
    if (make === undefined) throw new OAuthError(OAuthErrorCode.InvalidToken, "Unknown token.");
    return { ...make(), token: value };
  },
};

const OAUTH = {
  verifier,
  requiredScopes: ["decks"],
  metadata: {
    oauthMetadata: {
      issuer: "https://auth.example.com",
      authorization_endpoint: "https://auth.example.com/authorize",
      token_endpoint: "https://auth.example.com/token",
      response_types_supported: ["code"],
    },
    resourceServerUrl: RESOURCE,
    scopesSupported: ["decks"],
    resourceName: "lilydeck",
  },
};

let handler: HttpHandler | undefined;
const clients: HttpClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await handler?.close();
  handler = undefined;
});

/** Maps the token subject to the principal, as a host would. */
function open(seen: AuthRequest[] = [], options: LilydeckMcpOptions = {}): HttpHandler {
  const mcp = createLilydeckMcp({
    ...options,
    auth: {
      ...options.auth,
      authenticate: (request) => {
        seen.push(request);
        const sub = request.authInfo?.extra?.sub;
        return typeof sub === "string" ? { id: sub } : null;
      },
    },
  });
  handler = createHttpHandler(mcp, { allowedHosts: ["mcp.example.com"], oauth: OAUTH });
  return handler;
}

async function send(request: Request): Promise<Response> {
  const response = await handler!.fetch(request);
  expectNoCors(response);
  return response;
}

const withToken = (value?: string, headers: Record<string, string> = {}) =>
  post(
    TOOLS_LIST,
    value === undefined ? headers : { authorization: `Bearer ${value}`, ...headers },
    ENDPOINT,
  );

async function connect(value: string, era: "legacy" | "modern" = "legacy"): Promise<HttpClient> {
  const client = await clientFor(handler!, {
    era,
    url: ENDPOINT,
    headers: { authorization: `Bearer ${value}` },
  });
  clients.push(client);
  return client;
}

describe("refusals", () => {
  it("no token is 401 with resource_metadata in WWW-Authenticate", async () => {
    open();
    const response = await send(withToken());
    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toMatch(/^Bearer /);
    expect(challenge).toContain(`resource_metadata="${METADATA_URL}"`);
    expect((await send(withToken(undefined, { authorization: "Basic abc" }))).status).toBe(401);
  });

  it.each([
    ["an unknown token", "tok-unknown"],
    ["a token without expiresAt", "tok-no-expiry"],
    ["an expired token", "tok-expired"],
    ["a token for another resource", "tok-other-resource"],
    ["a token without a resource", "tok-no-resource"],
  ])("%s is 401", async (_what, value) => {
    const seen: AuthRequest[] = [];
    open(seen);
    const response = await send(withToken(value));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata=");
    expect(seen).toHaveLength(0);
  });

  it("a token without the required scopes is 403 insufficient_scope", async () => {
    open();
    const response = await send(withToken("tok-no-scope"));
    expect(response.status).toBe(403);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="decks"');
  });

  it("a verifier exception is 500 without its text and goes to onError", async () => {
    const onError = vi.fn();
    const logged: unknown[] = [];
    const logger = {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (...args: unknown[]) => void logged.push(args),
    };
    open([], { hooks: { onError }, logger });
    const response = await send(withToken("tok-crash"));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toMatch(/secret|store down/);
    expect(onError).toHaveBeenCalledTimes(1);
    const event = onError.mock.calls[0]?.[0] as { errorId: string; error: Error };
    expect(event.error.message).toContain("store down");
    expect(event.errorId).toMatch(/[0-9a-f-]{36}/);
    expect(logged).toHaveLength(1);
  });
});

describe("the verifier's answer", () => {
  const answers: [string, () => unknown][] = [
    // A string would turn the SDK's scope check into a substring search.
    ["scopes as a string", () => ({ ...token(), scopes: "decks-readonly" })],
    ["an infinite expiresAt", () => ({ ...token(), expiresAt: Infinity })],
    ["a NaN expiresAt", () => ({ ...token(), expiresAt: Number.NaN })],
    ["a string expiresAt", () => ({ ...token(), expiresAt: String(hour()) })],
    ["no clientId", () => ({ ...token(), clientId: undefined })],
    ["a numeric token", () => ({ ...token(), token: 1 })],
    ["scopes with a number", () => ({ ...token(), scopes: ["decks", 1] })],
    ["a resource that is not a URL", () => ({ ...token(), resource: 42 })],
    ["a resource string that does not parse", () => ({ ...token(), resource: "not a url" })],
    ["null", () => null],
  ];

  it.each(answers)(
    "%s is 500, reported to onError, never reaches authenticate",
    async (_what, make) => {
      const onError = vi.fn();
      const seen: AuthRequest[] = [];
      const mcp = createLilydeckMcp({
        hooks: { onError },
        auth: { authenticate: (request) => (seen.push(request), { id: "alice" }) },
      });
      handler = createHttpHandler(mcp, {
        allowedHosts: ["mcp.example.com"],
        oauth: { ...OAUTH, verifier: { verifyAccessToken: async () => make() as AuthInfo } },
      });
      const response = await send(withToken("tok-secret-value"));
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain("tok-secret-value");
      expect(seen).toHaveLength(0);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(onError.mock.calls[0]?.[0])).not.toContain("tok-secret-value");
      expect(String((onError.mock.calls[0]?.[0] as { error: Error }).error)).not.toContain(
        "tok-secret-value",
      );
    },
  );

  it("what was checked is what the scope check sees: a getter cannot answer twice", async () => {
    let reads = 0;
    const answer = { ...token(), token: "tok-getter" } as Record<string, unknown>;
    // An array without the scope for the check, then a string containing it as a substring.
    Object.defineProperty(answer, "scopes", {
      enumerable: true,
      get: () => (reads++ === 0 ? [] : "xx-decks-xx"),
    });
    const seen: AuthRequest[] = [];
    const mcp = createLilydeckMcp({
      auth: { authenticate: (request) => (seen.push(request), { id: "alice" }) },
    });
    handler = createHttpHandler(mcp, {
      allowedHosts: ["mcp.example.com"],
      oauth: {
        ...OAUTH,
        verifier: { verifyAccessToken: async () => answer as unknown as AuthInfo },
      },
    });
    const response = await send(withToken("tok-getter"));
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(seen).toHaveLength(0);
  });

  it("unknown fields and extra of an accepted answer reach authenticate", async () => {
    const seen: AuthRequest[] = [];
    const mcp = createLilydeckMcp({
      auth: { authenticate: (request) => (seen.push(request), { id: "alice" }) },
    });
    handler = createHttpHandler(mcp, {
      allowedHosts: ["mcp.example.com"],
      oauth: {
        ...OAUTH,
        verifier: {
          verifyAccessToken: async (value) =>
            ({ ...token(), token: value, custom: 7 }) as unknown as AuthInfo,
        },
      },
    });
    expect((await send(withToken("tok-extra"))).status).toBe(200);
    expect(seen[0]?.authInfo).toMatchObject({ custom: 7, extra: { sub: "alice" } });
  });

  it("a resource given as a URL string is accepted", async () => {
    const seen: AuthRequest[] = [];
    const mcp = createLilydeckMcp({
      auth: { authenticate: (request) => (seen.push(request), { id: "alice" }) },
    });
    handler = createHttpHandler(mcp, {
      allowedHosts: ["mcp.example.com"],
      oauth: {
        ...OAUTH,
        verifier: {
          verifyAccessToken: async (value) =>
            ({ ...token(), token: value, resource: ENDPOINT }) as unknown as AuthInfo,
        },
      },
    });
    expect((await send(withToken("tok-string-resource"))).status).toBe(200);
    expect(seen).toHaveLength(1);
  });
});

describe("check order", () => {
  it("a foreign Host or Origin with a missing token is 403, not 401", async () => {
    open();
    expect((await send(withToken(undefined, { host: "evil.example" }))).status).toBe(403);
    expect((await send(withToken(undefined, { origin: "https://evil.example" }))).status).toBe(403);
  });

  it("an unknown path with a bad token is 404; a GET without a token is 405", async () => {
    open();
    const elsewhere = post(
      TOOLS_LIST,
      { authorization: "Bearer nope" },
      "https://mcp.example.com/x",
    );
    expect((await send(elsewhere)).status).toBe(404);
    const get = new Request(ENDPOINT, { method: "GET" });
    const response = await send(get);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("a huge body without a token is 401 and the body is not read", async () => {
    open();
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    const request = new Request(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body,
      duplex: "half",
    } as RequestInit);
    expect((await send(request)).status).toBe(401);
    expect(request.bodyUsed).toBe(false);
    expect(pulled).toBeLessThanOrEqual(1);
  });
});

describe("protected resource metadata", () => {
  it("is served without a token and names the resource and the authorization server", async () => {
    open();
    const response = await send(new Request(METADATA_URL));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      resource: ENDPOINT,
      authorization_servers: ["https://auth.example.com"],
      scopes_supported: ["decks"],
      resource_name: "lilydeck",
    });
    const as = await send(
      new Request("https://mcp.example.com/.well-known/oauth-authorization-server"),
    );
    expect(await as.json()).toMatchObject({ issuer: "https://auth.example.com" });
  });

  it("passes the Host and Origin checks and answers GET and HEAD only", async () => {
    open();
    const foreign = new Request(METADATA_URL, { headers: { host: "evil.example" } });
    expect((await send(foreign)).status).toBe(403);
    const origin = new Request(METADATA_URL, { headers: { origin: "null" } });
    expect((await send(origin)).status).toBe(403);
    const head = await send(new Request(METADATA_URL, { method: "HEAD" }));
    expect(head.status).toBe(200);
    for (const method of ["OPTIONS", "POST"]) {
      const response = await send(new Request(METADATA_URL, { method }));
      expect(response.status, method).toBe(405);
    }
  });
});

describe("accepted tokens", () => {
  it.each(["legacy", "modern"] as const)(
    "the token information reaches authenticate (%s era)",
    async (era) => {
      const seen: AuthRequest[] = [];
      open(seen);
      const c = await connect("tok-alice-secret", era);
      expectOk(await c.call("deck_create", {}));
      const request = seen.at(-1);
      expect(request?.transport).toBe("http");
      expect(request?.authInfo).toMatchObject({
        clientId: "agent-app",
        scopes: ["decks"],
        extra: { sub: "alice" },
        token: "tok-alice-secret",
      });
      expect(String(request?.authInfo?.resource)).toBe(ENDPOINT);
    },
  );

  it("two subjects of one OAuth client do not see each other's decks", async () => {
    open();
    const alice = await connect("tok-alice-secret");
    const bob = await connect("tok-bob-secret", "modern");
    const deck = expectOk(await alice.call("deck_create", { title: "Alice" }));
    expectError(await bob.call("deck_outline", { deckId: deck.deckId }), "mcp/forbidden");
    const own = expectOk(await bob.call("deck_create", {}));
    expectError(await alice.call("deck_outline", { deckId: own.deckId }), "mcp/forbidden");
    expectOk(await alice.call("deck_outline", { deckId: deck.deckId }));
  });

  it("the token reaches no hook, store, log or event", async () => {
    const recorded: unknown[] = [];
    const record = (...args: unknown[]) => void recorded.push(args);
    const logger = { debug: record, info: record, warn: record, error: record };
    open([], {
      logger,
      hooks: {
        beforeTool: record,
        afterTool: record,
        onDeckChange: record,
        onError: record,
      },
      auth: { authorize: (request) => (record(request), true) },
    });
    const c = await connect("tok-alice-secret", "modern");
    const deck = expectOk(await c.call("deck_create", {}));
    expectOk(await c.call("deck_outline", { deckId: deck.deckId }));
    expect(recorded.length).toBeGreaterThan(3);
    expect(JSON.stringify(recorded)).not.toContain("tok-alice-secret");
  });
});
