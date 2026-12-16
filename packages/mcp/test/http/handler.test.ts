/**
 * 14-mcp.md, "HTTP" and "Критерии приёмки" → "Транспорты": creation-time `TypeError`s and
 * the request checks (`Host`, `Origin`, path, method, body) in their order.
 */
import { Server } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLilydeckMcp } from "../../src/create_mcp.ts";
import { createHttpHandler, type HttpHandler, type HttpOptions } from "../../src/http/index.ts";
import type { LilydeckMcp } from "../../src/types.ts";
import { INITIALIZE, JSON_HEADERS, TOOLS_LIST, expectNoCors, post } from "./support.ts";

const anonymous = () => createLilydeckMcp();
const authenticated = () => createLilydeckMcp({ auth: { authenticate: () => ({ id: "alice" }) } });

const oauth = (
  resourceServerUrl = "https://mcp.example.com/mcp",
): NonNullable<HttpOptions["oauth"]> => ({
  verifier: { verifyAccessToken: async () => ({ token: "t", clientId: "c", scopes: [] }) },
  metadata: {
    oauthMetadata: {
      issuer: "https://auth.example.com",
      authorization_endpoint: "https://auth.example.com/authorize",
      token_endpoint: "https://auth.example.com/token",
      response_types_supported: ["code"],
    },
    resourceServerUrl: new URL(resourceServerUrl),
  },
});

let handler: HttpHandler | undefined;
afterEach(async () => {
  await handler?.close();
  handler = undefined;
});

function open(mcp: LilydeckMcp = anonymous(), options: Partial<HttpOptions> = {}): HttpHandler {
  handler = createHttpHandler(mcp, {
    allowedHosts: ["localhost"],
    allowAnonymous: true,
    ...options,
  });
  return handler;
}

async function send(request: Request): Promise<Response> {
  const response = await handler!.fetch(request);
  expectNoCors(response);
  return response;
}

describe("creation", () => {
  it("needs authenticate unless allowAnonymous is true", () => {
    expect(() => createHttpHandler(anonymous(), { allowedHosts: ["localhost"] })).toThrow(
      TypeError,
    );
    expect(() =>
      createHttpHandler(anonymous(), { allowedHosts: ["localhost"], allowAnonymous: false }),
    ).toThrow(/authenticate/);
    expect(() => createHttpHandler(authenticated(), { allowedHosts: ["localhost"] })).not.toThrow();
  });

  it("refuses oauth without authenticate, even with allowAnonymous", () => {
    expect(() =>
      createHttpHandler(anonymous(), {
        allowedHosts: ["mcp.example.com"],
        allowAnonymous: true,
        oauth: oauth(),
      }),
    ).toThrow(TypeError);
  });

  it("needs a non-empty allowedHosts of host names without ports", () => {
    const mcp = authenticated();
    expect(() => createHttpHandler(mcp, {} as HttpOptions)).toThrow(TypeError);
    expect(() => createHttpHandler(mcp, { allowedHosts: [] })).toThrow(TypeError);
    expect(() => createHttpHandler(mcp, { allowedHosts: ["localhost:3000"] })).toThrow(TypeError);
    expect(() => createHttpHandler(mcp, { allowedHosts: ["a.example/x"] })).toThrow(TypeError);
    expect(() => createHttpHandler(mcp, { allowedHosts: ["[::1]", "LocalHost"] })).not.toThrow();
  });

  it("refuses a resource URL whose path differs from the endpoint path", () => {
    const mcp = authenticated();
    const base = { allowedHosts: ["mcp.example.com"] };
    expect(() =>
      createHttpHandler(mcp, { ...base, oauth: oauth("https://mcp.example.com/api") }),
    ).toThrow(/differs from the endpoint path/);
    expect(() =>
      createHttpHandler(mcp, { ...base, oauth: oauth("https://mcp.example.com/") }),
    ).toThrow(TypeError);
    expect(() =>
      createHttpHandler(mcp, {
        ...base,
        path: "/api",
        oauth: oauth("https://mcp.example.com/api"),
      }),
    ).not.toThrow();
  });

  it("refuses unknown keys, wrong types and objects not made by createLilydeckMcp", () => {
    const mcp = authenticated();
    const base = { allowedHosts: ["localhost"] };
    expect(() => createHttpHandler(mcp, { ...base, cors: true } as HttpOptions)).toThrow(
      /cors: unknown option/,
    );
    expect(() => createHttpHandler(mcp, { ...base, maxRequestBytes: 0 })).toThrow(TypeError);
    expect(() => createHttpHandler(mcp, { ...base, maxRequestBytes: "1" as never })).toThrow(
      TypeError,
    );
    expect(() => createHttpHandler(mcp, { ...base, path: "mcp" })).toThrow(TypeError);
    expect(() => createHttpHandler(mcp, { ...base, allowAnonymous: "yes" as never })).toThrow(
      TypeError,
    );
    expect(() => createHttpHandler(mcp, null as never)).toThrow(TypeError);
    expect(() =>
      createHttpHandler({ createServer: mcp.createServer } as unknown as LilydeckMcp, base),
    ).toThrow(TypeError);
  });

  it("learns whether authenticate is configured from the instance's settings, not its properties", () => {
    // The instance is frozen: a property added from outside does not stick. Either way the
    // handler still needs authenticate or allowAnonymous.
    const mcp = anonymous();
    expect(Object.isFrozen(mcp)).toBe(true);
    expect(Reflect.defineProperty(mcp, "authenticated", { value: true })).toBe(false);
    expect(() => createHttpHandler(mcp, { allowedHosts: ["localhost"] })).toThrow(
      /no authenticate callback/,
    );
    expect(() =>
      createHttpHandler(mcp, {
        allowedHosts: ["mcp.example.com"],
        allowAnonymous: true,
        oauth: oauth(),
      }),
    ).toThrow(/requires the authenticate callback/);
    // A look-alike object carrying anything it likes is not an instance.
    const fake = { ...mcp, authenticate: () => ({ id: "x" }) } as unknown as LilydeckMcp;
    expect(() => createHttpHandler(fake, { allowedHosts: ["localhost"] })).toThrow(
      /must be an instance from createLilydeckMcp/,
    );
  });

  it("refuses a non-HTTPS issuer outside localhost", () => {
    const options = oauth();
    options.metadata.oauthMetadata.issuer = "http://auth.example.com";
    expect(() =>
      createHttpHandler(authenticated(), { allowedHosts: ["mcp.example.com"], oauth: options }),
    ).toThrow(TypeError);
  });
});

describe("Host and Origin", () => {
  it("a foreign Host is 403", async () => {
    open();
    const response = await send(post(TOOLS_LIST, { host: "evil.example" }));
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("tools");
    expect((await send(post(TOOLS_LIST, {}, "http://evil.example/mcp"))).status).toBe(403);
    expect((await send(post(TOOLS_LIST, { host: "evil@localhost" }))).status).toBe(403);
  });

  it("a Host with a port and another letter case is accepted", async () => {
    open(anonymous(), { allowedHosts: ["localhost", "[::1]"] });
    expect((await send(post(TOOLS_LIST, { host: "LOCALHOST:8080" }))).status).toBe(200);
    expect((await send(post(TOOLS_LIST, { host: "[::1]:8080" }))).status).toBe(200);
  });

  it("a foreign Origin, Origin: null and an unparsable Origin are 403", async () => {
    open();
    for (const origin of ["https://evil.example", "null", "not a url", ""]) {
      expect((await send(post(TOOLS_LIST, { origin }))).status, origin).toBe(403);
    }
  });

  it("an Origin whose host name is allowed passes, with any port and scheme", async () => {
    open();
    expect((await send(post(TOOLS_LIST, { origin: "http://localhost:5173" }))).status).toBe(200);
    expect((await send(post(TOOLS_LIST, { origin: "https://LOCALHOST" }))).status).toBe(200);
  });
});

describe("path and method", () => {
  it("an unknown path is 404", async () => {
    open();
    for (const url of ["http://localhost/", "http://localhost/mcp/", "http://localhost/other"]) {
      expect((await send(post(TOOLS_LIST, {}, url))).status, url).toBe(404);
    }
    // Without oauth the well-known documents do not exist either.
    const wellKnown = "http://localhost/.well-known/oauth-protected-resource/mcp";
    expect((await send(new Request(wellKnown))).status).toBe(404);
  });

  it("serves a custom path", async () => {
    open(anonymous(), { path: "/rpc" });
    expect((await send(post(TOOLS_LIST, {}, "http://localhost/rpc"))).status).toBe(200);
    expect((await send(post(TOOLS_LIST))).status).toBe(404);
  });

  it.each(["GET", "DELETE", "OPTIONS", "PUT", "PATCH", "HEAD"])(
    "%s on the endpoint is 405 with Allow: POST",
    async (method) => {
      open();
      const response = await send(
        new Request("http://localhost/mcp", {
          method,
          headers: {
            ...JSON_HEADERS,
            origin: "http://localhost",
            "access-control-request-method": "POST",
          },
        }),
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
    },
  );
});

describe("body", () => {
  it("a body that is not application/json is 415", async () => {
    open();
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonx"]) {
      expect((await send(post(TOOLS_LIST, { "content-type": type }))).status, type).toBe(415);
    }
    const missing = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { accept: JSON_HEADERS.accept },
      body: new Uint8Array([123, 125]),
    });
    expect((await send(missing)).status).toBe(415);
    expect(
      (await send(post(TOOLS_LIST, { "content-type": "application/json; charset=utf-8" }))).status,
    ).toBe(200);
  });

  it("a body over the limit is 413 with a Content-Length", async () => {
    open(anonymous(), { maxRequestBytes: 1000 });
    const big = JSON.stringify({ ...TOOLS_LIST, pad: "x".repeat(2000) });
    const response = await send(post(big, { "content-length": String(big.length) }));
    expect(response.status).toBe(413);
    // At the limit is fine.
    const list = JSON.stringify(TOOLS_LIST);
    const fits = list + " ".repeat(1000 - list.length);
    expect(fits.length).toBe(1000);
    expect((await send(post(fits))).status).toBe(200);
  });

  it("a streamed body over the limit is 413 counted on bytes read, whatever Content-Length says", async () => {
    open(anonymous(), { maxRequestBytes: 64 * 1024 });
    const streamed = (body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { ...JSON_HEADERS, ...headers },
        body,
        duplex: "half",
      } as RequestInit);
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(16 * 1024).fill(32));
      },
    });
    expect((await send(streamed(endless))).status).toBe(413);
    // The endless stream is not read to the end.
    expect(pulled).toBeLessThan(10);
    // A Content-Length that lies does not help: 80 KiB announced as 10 bytes.
    expect((await send(streamed(chunks(5), { "content-length": "10" }))).status).toBe(413);
  });

  it("an invalid JSON body is a parse error", async () => {
    open();
    const response = await send(post("{nope"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: -32700 } });
  });

  it("a JSON-RPC batch and a body that is not an object are 400, before authenticate", async () => {
    const authenticate = vi.fn(() => ({ id: "alice" }));
    const onError = vi.fn();
    open(createLilydeckMcp({ auth: { authenticate }, hooks: { onError } }), {
      allowAnonymous: false,
    });
    const call = {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "deck_create", arguments: {} },
    };
    for (const body of [[call], [INITIALIZE, TOOLS_LIST], [], null, 1, "x", true]) {
      const response = await send(post(JSON.stringify(body)));
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toMatchObject({ jsonrpc: "2.0", error: { code: -32600 } });
    }
    expect(authenticate).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});

/** A stream of `count` chunks of 16 KiB. */
function chunks(count: number): ReadableStream<Uint8Array> {
  let left = count;
  return new ReadableStream({
    pull(controller) {
      if (left-- === 0) controller.close();
      else controller.enqueue(new Uint8Array(16 * 1024).fill(32));
    },
  });
}

describe("statelessness", () => {
  it("two consecutive requests are served without a session", async () => {
    // The instance is frozen; every protocol server connects once, so connections are counted.
    const spy = vi.spyOn(Server.prototype, "connect");
    open(anonymous());
    const first = await send(post(INITIALIZE));
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("application/json");
    expect(first.headers.get("mcp-session-id")).toBeNull();
    for (let i = 0; i < 2; i += 1) {
      const response = await send(post(TOOLS_LIST));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("mcp-session-id")).toBeNull();
      const body = (await response.json()) as { result: { tools: unknown[] } };
      expect(body.result.tools).toHaveLength(14);
    }
    expect(spy).toHaveBeenCalledTimes(3);
    expect(new Set(spy.mock.contexts).size).toBe(3);
    spy.mockRestore();
  });

  it("after close every request is refused", async () => {
    const h = open();
    await h.close();
    expect((await h.fetch(post(TOOLS_LIST))).status).toBe(503);
  });
});

describe("failures of the HTTP layer", () => {
  it("an unexpected failure is a 500 with an errorId only, reported to onError", async () => {
    const onError = vi.fn();
    open(createLilydeckMcp({ hooks: { onError } }));
    const request = post(TOOLS_LIST);
    // A request whose headers throw when read: nothing the client can send, but it must not escape.
    Object.defineProperty(request, "url", {
      get() {
        throw new Error("secret at /srv/internal");
      },
    });
    const response = await send(request);
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("secret");
    const errorId = (JSON.parse(text) as { error: { data: { errorId: string } } }).error.data
      .errorId;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ errorId });
    expect((onError.mock.calls[0]?.[0] as { error: Error }).error.message).toContain("secret");
  });

  /** A modern-era `tools/list` with the given protocol revision. */
  const modernList = (revision: string) =>
    post(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": revision,
            "io.modelcontextprotocol/clientInfo": { name: "raw", version: "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
      { "mcp-protocol-version": revision, "mcp-method": "tools/list" },
    );

  it.each(["modern", "legacy"] as const)(
    "a server-side fault of the SDK path is a 500 with an errorId, reported to onError (%s era)",
    async (era) => {
      const onError = vi.fn();
      const debug = vi.fn();
      const mcp = createLilydeckMcp({
        hooks: { onError },
        logger: { debug, info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });
      open(mcp);
      // The protocol server cannot be connected: a fault below the HTTP checks.
      const spy = vi
        .spyOn(Server.prototype, "connect")
        .mockRejectedValue(new Error("secret factory failure"));
      const response = await send(
        era === "modern" ? modernList("2026-07-28") : post(TOOLS_LIST),
      ).finally(() => spy.mockRestore());
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).not.toContain("secret");
      const body = JSON.parse(text) as { error: { data: { code: string; errorId: string } } };
      expect(body.error.data.code).toBe("mcp/internal");
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toMatchObject({ errorId: body.error.data.errorId });
      expect((onError.mock.calls[0]?.[0] as { error: Error }).error.message).toContain("secret");
    },
  );

  it("a refusal of the client's request by the SDK is not reported to onError", async () => {
    const onError = vi.fn();
    const debug = vi.fn();
    open(
      createLilydeckMcp({
        hooks: { onError },
        logger: { debug, info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      }),
    );
    const response = await send(modernList("2099-01-01"));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(onError).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalled();
  });
});
