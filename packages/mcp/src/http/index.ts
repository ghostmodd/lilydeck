/**
 * Entry point `lilydeck-mcp/http` (14-mcp.md, "HTTP"): a Fetch API handler for any runtime
 * with `Request` and `Response`. Stateless: a new protocol server per `POST`, one JSON
 * document per answer, `transport` is `"http"`.
 *
 * Every request passes the checks in the order of the spec, each only if the previous one
 * passed: `Host`, `Origin`, path, method, bearer token (OAuth mode), body. Only then is the
 * request handed to a fresh protocol server:
 *
 * - the 2026-07-28 era goes to the SDK's `createMcpHandler`, a fresh one per request so that
 *   its error reports can be told apart (see `serveModern`). Its default response mode answers
 *   with one JSON document unless the server sends a message before the result, which this
 *   server never does. `responseMode: "json"` is not used: the SDK then writes a warning to
 *   `console.warn` on every creation, and silencing it would mean replacing a global;
 * - the 2025 era goes to a `WebStandardStreamableHTTPServerTransport` without sessions and
 *   with `enableJsonResponse`, because the SDK's own stateless fallback answers with an SSE
 *   stream.
 *
 * No CORS headers are set anywhere. An unexpected failure of this layer is a `500` with an
 * `errorId` only; the exception goes to `logger.error` and `onError`.
 */
import {
  OAuthError,
  WebStandardStreamableHTTPServerTransport,
  bearerAuthChallengeResponse,
  createMcpHandler,
  isJsonContentType,
  isLegacyRequest,
  verifyBearerToken,
  type AuthInfo,
  type AuthMetadataOptions,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { settingsOf } from "../create_mcp.ts";
import { newErrorId, reportError } from "../pipeline/report.ts";
import type { ToolSettings } from "../tools/contract.ts";
import type { LilydeckMcp } from "../types.ts";
import { readBody } from "./body.ts";
import { rememberHandlerSettings } from "./handler_settings.ts";
import { parseHttpOptions, type CheckedHttpOptions, type CheckedOAuth } from "./options.ts";

// What a host needs to write a verifier without depending on the SDK itself.
export { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
export type {
  AuthInfo,
  AuthMetadataOptions,
  OAuthTokenVerifier,
} from "@modelcontextprotocol/server";

export interface HttpHandler {
  fetch(request: Request): Promise<Response>;
  close(): Promise<void>;
}

export interface HttpOptions {
  /** Host names without a port that the server answers to. Required and not empty. */
  allowedHosts: readonly string[];
  /** Endpoint path. Default `"/mcp"`. */
  path?: string;
  /** OAuth 2.1 resource server mode. Types and behaviour are those of the SDK helpers. */
  oauth?: {
    verifier: OAuthTokenVerifier;
    metadata: AuthMetadataOptions;
    requiredScopes?: readonly string[];
  };
  /** Allow running without `authenticate`. Default `false`. */
  allowAnonymous?: boolean;
  /** Default 16 MiB. */
  maxRequestBytes?: number;
}

/**
 * The verifier's answer as the SDK helpers rely on it. A missing `expiresAt` or `resource`
 * is left to them (`401`); a value of the wrong kind is the host's bug. Other keys pass. The
 * parsed copy, not the host's object, goes on: a getter cannot answer differently later.
 */
const AuthInfoSchema = z.looseObject({
  token: z.string(),
  clientId: z.string(),
  scopes: z.array(z.string()),
  expiresAt: z.number().optional(),
  resource: z
    .union([
      z.instanceof(URL),
      z.string().refine((value) => {
        try {
          return new URL(value).href !== "";
        } catch {
          return false;
        }
      }),
    ])
    .optional(),
});

/** A JSON-RPC error document without a request id, as the SDK answers transport refusals. */
const refusal = (status: number, message: string, headers?: Record<string, string>): Response =>
  Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    headers === undefined ? { status } : { status, headers },
  );

/** The client is gone; nobody reads this answer. */
const clientGone = (): Response => new Response(null, { status: 499 });

/** Host name of a `Host` header value; `undefined` when it is not a plain `host[:port]`. */
function hostnameOf(host: string): string | undefined {
  if (host === "" || /[\s@/\\?#]/.test(host)) return undefined;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return undefined;
  }
}

/** Host name of an `Origin` header value; `undefined` for `null` and anything unparsable. */
function originHostnameOf(origin: string): string | undefined {
  try {
    const hostname = new URL(origin).hostname;
    return hostname === "" ? undefined : hostname;
  } catch {
    return undefined;
  }
}

/** An OAuth metadata document: `GET` and `HEAD` only, no CORS. */
function metadataDocument(request: Request, document: unknown): Response {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return refusal(405, "Method not allowed.", { Allow: "GET, HEAD" });
  }
  const response = Response.json(document);
  return method === "HEAD" ? new Response(null, { headers: response.headers }) : response;
}

/**
 * Throws `TypeError` without `authenticate` unless `allowAnonymous`, for `oauth` without
 * `authenticate`, and for invalid options.
 */
export function createHttpHandler(mcp: LilydeckMcp, options: HttpOptions): HttpHandler {
  const found = settingsOf(mcp);
  if (found === undefined) {
    throw new TypeError("createHttpHandler: mcp must be an instance from createLilydeckMcp.");
  }
  const settings: ToolSettings = found;
  const checked: CheckedHttpOptions = parseHttpOptions(
    settings.authenticate !== undefined,
    options,
  );
  const { allowedHosts, path, oauth, maxRequestBytes } = checked;

  /** Refusals of the protocol layer (bad envelope, wrong version): the client's mistake. */
  const protocolRefusal = (error: Error): void => {
    settings.logger.debug("lilydeck-mcp: HTTP request refused by the protocol layer", {
      message: error.message,
    });
  };
  const factory = () => mcp.createServer({ transport: "http" });
  /** Teardowns of exchanges in flight. */
  const inflight = new Set<() => void>();
  let closed = false;

  /** A `500` with an `errorId` only; every exception goes to `logger.error` and `onError`. */
  async function unexpected(...errors: unknown[]): Promise<Response> {
    const errorId = newErrorId();
    for (const error of errors) {
      await reportError(settings, { errorId, error }, "HTTP layer failed");
    }
    return Response.json(
      {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: `Internal error (errorId ${errorId}).`,
          data: { code: "mcp/internal", errorId },
        },
        id: null,
      },
      { status: 500 },
    );
  }

  /** Step 5: the bearer token. A `Response` is the refusal. */
  async function verifyToken(request: Request, config: CheckedOAuth): Promise<AuthInfo | Response> {
    const { requiredScopes, resourceMetadataUrl } = config;
    // As `requireBearerAuth` of the SDK: the first of several comma-joined values.
    const [header] = (request.headers.get("authorization") ?? "").split(",");
    // The answer is checked before the SDK uses it; a wrong one fails like an exception, and
    // only the checked copy goes on.
    const verifier: OAuthTokenVerifier = {
      async verifyAccessToken(token) {
        const info = await config.verifier.verifyAccessToken(token);
        const checked = AuthInfoSchema.safeParse(info);
        if (!checked.success) {
          const fields = checked.error.issues.map((issue) => issue.path.join(".") || "(answer)");
          throw new TypeError(
            `The OAuth token verifier returned an invalid AuthInfo: ${[...new Set(fields)].join(", ")}.`,
          );
        }
        return checked.data as AuthInfo;
      },
    };
    try {
      return await verifyBearerToken(header === "" ? undefined : header, {
        verifier,
        requiredScopes,
        resourceMetadataUrl,
        expectedResource: config.resource,
      });
    } catch (error) {
      if (!(error instanceof OAuthError)) {
        await reportError(
          settings,
          { errorId: newErrorId(), error },
          "OAuth token verifier failed",
        );
      }
      // 401 invalid_token, 403 insufficient_scope, 500 without the exception text.
      return bearerAuthChallengeResponse(error, { requiredScopes, resourceMetadataUrl });
    }
  }

  /** A 2025-era exchange: a fresh server over a sessionless transport answering in JSON. */
  async function serveLegacy(
    request: Request,
    parsedBody: unknown,
    authInfo: AuthInfo | undefined,
  ): Promise<Response> {
    const server = factory();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    transport.onerror = protocolRefusal;
    await server.connect(transport);
    let release: (response: Response) => void = () => {};
    const gone = new Promise<Response>((resolve) => (release = resolve));
    // Closing the server aborts the signals of its handlers: the call ends as mcp/cancelled.
    const teardown = () => {
      release(clientGone());
      void transport.close().catch(() => {});
      void server.close().catch(() => {});
    };
    request.signal.addEventListener("abort", teardown, { once: true });
    inflight.add(teardown);
    try {
      if (request.signal.aborted) return clientGone();
      return await Promise.race([
        transport.handleRequest(request, {
          parsedBody,
          ...(authInfo === undefined ? {} : { authInfo }),
        }),
        gone,
      ]);
    } finally {
      request.signal.removeEventListener("abort", teardown);
      inflight.delete(teardown);
      teardown();
    }
  }

  /**
   * A 2026-era exchange. The SDK gives one `onerror` to client refusals and server faults
   * alike, so each request gets its own SDK handler: what it reports belongs to this request,
   * and the status of its answer tells the two apart. A `5xx` is a fault (`onError`, an
   * `errorId`, no exception text); anything else was the client's mistake (debug log). What
   * is reported after the answer only goes to the debug log.
   */
  async function serveModern(
    request: Request,
    parsedBody: unknown,
    authInfo: AuthInfo | undefined,
  ): Promise<Response> {
    let reported: Error[] | undefined = [];
    const handler = createMcpHandler(factory, {
      legacy: "reject",
      onerror: (error) => {
        if (reported === undefined) protocolRefusal(error);
        else reported.push(error);
      },
    });
    const teardown = () => void handler.close().catch(() => {});
    inflight.add(teardown);
    try {
      const response = await handler.fetch(request, {
        parsedBody,
        ...(authInfo === undefined ? {} : { authInfo }),
      });
      const errors = reported;
      reported = undefined;
      if (response.status >= 500) {
        return unexpected(
          ...(errors.length > 0 ? errors : [new Error(`The SDK answered ${response.status}.`)]),
        );
      }
      for (const error of errors) protocolRefusal(error);
      return response;
    } finally {
      reported = undefined;
      inflight.delete(teardown);
      teardown();
    }
  }

  async function serve(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 1. Host: without the port and case-insensitive.
    const hostname = hostnameOf(request.headers.get("host") ?? url.host);
    if (hostname === undefined || !allowedHosts.includes(hostname)) {
      return refusal(403, "Forbidden: host not allowed.");
    }

    // 2. Origin: only when present; `null` and unparsable values are refused.
    const origin = request.headers.get("origin");
    if (origin !== null) {
      const originHost = originHostnameOf(origin);
      if (originHost === undefined || !allowedHosts.includes(originHost)) {
        return refusal(403, "Forbidden: origin not allowed.");
      }
    }

    // 3. Path: OAuth metadata documents, the endpoint, nothing else.
    if (oauth !== undefined) {
      if (url.pathname === oauth.resourceMetadataPath) {
        return metadataDocument(request, oauth.resourceMetadata);
      }
      if (url.pathname === oauth.authorizationServerMetadataPath) {
        return metadataDocument(request, oauth.authorizationServerMetadata);
      }
    }
    if (url.pathname !== path) return refusal(404, "Not found.");

    // 4. Method: POST only. No sessions, no SSE streams, no CORS preflight.
    if (request.method.toUpperCase() !== "POST") {
      return refusal(405, "Method not allowed.", { Allow: "POST" });
    }

    // 5. The bearer token.
    let authInfo: AuthInfo | undefined;
    if (oauth !== undefined) {
      const verified = await verifyToken(request, oauth);
      if (verified instanceof Response) return verified;
      authInfo = verified;
    }

    // 6. The body: JSON, at most maxRequestBytes actually read.
    if (!isJsonContentType(request.headers.get("content-type"))) {
      return refusal(415, "Unsupported Media Type: Content-Type must be application/json.");
    }
    const body = await readBody(request, maxRequestBytes);
    if (body.kind === "too-large") {
      return refusal(413, `Payload Too Large: the body must not exceed ${maxRequestBytes} bytes.`);
    }
    if (body.kind === "unreadable") {
      return request.signal.aborted ? clientGone() : refusal(400, "The body could not be read.");
    }
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.bytes));
    } catch {
      return Response.json(
        { jsonrpc: "2.0", error: { code: -32700, message: "Parse error." }, id: null },
        { status: 400 },
      );
    }

    // One HTTP request is one call: no JSON-RPC batches, nothing but an object.
    if (typeof parsedBody !== "object" || parsedBody === null || Array.isArray(parsedBody)) {
      return Response.json(
        {
          jsonrpc: "2.0",
          error: {
            code: -32600,
            message: Array.isArray(parsedBody)
              ? "Invalid Request: JSON-RPC batches are not accepted."
              : "Invalid Request: the body must be a JSON-RPC object.",
          },
          id: null,
        },
        { status: 400 },
      );
    }

    if (await isLegacyRequest(request, parsedBody)) {
      return serveLegacy(request, parsedBody, authInfo);
    }
    const message = parsedBody as { id?: unknown; method?: unknown };
    if (message.method === "subscriptions/listen") {
      // A long-lived SSE stream; the server has nothing to notify about.
      return Response.json({
        jsonrpc: "2.0",
        error: { code: -32601, message: "Method not found: subscriptions/listen." },
        id: typeof message.id === "string" || typeof message.id === "number" ? message.id : null,
      });
    }
    return serveModern(request, parsedBody, authInfo);
  }

  const handler: HttpHandler = {
    async fetch(request) {
      if (closed) return refusal(503, "The server is shutting down.");
      try {
        return await serve(request);
      } catch (error) {
        if (request.signal.aborted) return clientGone();
        return unexpected(error);
      }
    },
    async close() {
      closed = true;
      for (const teardown of inflight) teardown();
      inflight.clear();
    },
  };
  rememberHandlerSettings(handler, settings);
  return handler;
}
