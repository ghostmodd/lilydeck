/**
 * HTTP server on `node:http` over `createHttpHandler` (14-mcp.md, "HTTP"). Listens on
 * `127.0.0.1:3000` unless told otherwise; `port: 0` picks a free port.
 *
 * The bridge between `node:http` and the Fetch API (`createNodeListener`, also for a host's
 * own server): the incoming message becomes a Web `Request` (method, URL from the `Host`
 * header, headers, streamed body) whose signal is aborted when the client goes away; the
 * `Response` is written back with its status, headers and streamed body. All checks live in
 * the handler.
 *
 * Timeouts of `serveHttp`: the headers must arrive within 10 s and the whole request (headers and body)
 * within 60 s, so a slow client cannot hold a socket forever. There is no socket idle
 * timeout: a long tool call sends nothing until its answer is ready.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { settingsOf } from "../create_mcp.ts";
import { createHttpHandler, type HttpHandler, type HttpOptions } from "../http/index.ts";
import { settingsOfHandler } from "../http/handler_settings.ts";
import { newErrorId, reportError } from "../pipeline/report.ts";
import type { LilydeckMcp } from "../types.ts";

export type ServeHttpOptions = Omit<HttpOptions, "allowedHosts"> & {
  allowedHosts?: readonly string[];
  host?: string;
  port?: number;
};

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 3000;
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 60_000;

/** Loopback addresses: the default `allowedHosts`, and no warning about anonymous access. */
export const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const LOOPBACK_ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;

const bodyless = (method: string): boolean => method === "GET" || method === "HEAD";

/**
 * Methods `new Request` refuses (TRACE; CONNECT never gets here). Such a request reaches the
 * handler under this stand-in name, which it refuses with `405` in its usual order of checks.
 */
const UNREPRESENTABLE = /^(CONNECT|TRACE|TRACK)$/i;
const UNREPRESENTABLE_STAND_IN = "X-UNREPRESENTABLE";

/**
 * The body of an incoming message as a Web stream. Unlike `Readable.toWeb`, cancelling it
 * does not destroy the socket: the rest of the body is read and discarded so that the
 * answer (`413`, say) reaches the client; `requestTimeout` bounds how long that lasts.
 *
 * The listeners run inside the HTTP parser, where an exception is uncaught and ends the
 * process. So once the stream is cancelled, closed or errored they are detached, and every
 * call on the controller is guarded: a client that keeps sending after a refusal changes
 * nothing.
 */
function bodyOf(req: IncomingMessage): ReadableStream<Uint8Array> {
  let detach = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      let settled = false;
      const guarded = (action: () => void) => {
        if (settled) return;
        try {
          action();
        } catch {
          // The stream is no longer readable; the rest of the body is discarded.
          detach();
        }
      };
      const onData = (chunk: Buffer) =>
        guarded(() => {
          controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          if ((controller.desiredSize ?? 0) <= 0) req.pause();
        });
      const onEnd = () => guarded(() => (detach(), controller.close()));
      const onError = (error: Error) => guarded(() => (detach(), controller.error(error)));
      detach = () => {
        settled = true;
        req.off("data", onData);
        req.off("end", onEnd);
        req.off("error", onError);
        req.resume();
      };
      req.on("data", onData);
      req.on("end", onEnd);
      req.on("error", onError);
      req.pause();
    },
    pull() {
      req.resume();
    },
    cancel() {
      detach();
    },
  });
}

/** The Web `Request` of an incoming message; `undefined` when its `Host` is unusable. */
function toRequest(req: IncomingMessage, signal: AbortSignal): Request | undefined {
  let url: URL;
  try {
    url = new URL(req.url ?? "/", `http://${req.headers.host ?? ""}`);
  } catch {
    return undefined;
  }
  const headers = new Headers();
  for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
    headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
  }
  const method = UNREPRESENTABLE.test(req.method ?? "")
    ? UNREPRESENTABLE_STAND_IN
    : (req.method ?? "GET");
  return new Request(url, {
    method,
    headers,
    signal,
    ...(bodyless(method) ? {} : { body: bodyOf(req), duplex: "half" }),
  } as RequestInit);
}

async function writeResponse(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") res.setHeader(name, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader("set-cookie", cookies);
  // A body the handler did not read to the end (a refusal, a 413) is read and discarded,
  // as Node does by default: closing the socket instead would reset the connection before
  // a client that is still sending reads the answer. `requestTimeout` bounds the drain.
  if (!req.complete) {
    req.removeAllListeners("data");
    req.resume();
  }
  if (response.body === null) {
    res.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body as never), res);
}

function checkServeOptions(options: unknown): {
  host: string;
  port: number;
  handlerOptions: HttpOptions;
} {
  if (
    options !== undefined &&
    (typeof options !== "object" || options === null || Array.isArray(options))
  ) {
    throw new TypeError("serveHttp: options must be an object or undefined.");
  }
  const {
    host = DEFAULT_HOST,
    port = DEFAULT_PORT,
    ...rest
  } = (options ?? {}) as Record<string, unknown>;
  if (typeof host !== "string" || host === "") {
    throw new TypeError("serveHttp: options/host must be a non-empty string.");
  }
  if (typeof port !== "number" || !Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new TypeError("serveHttp: options/port must be an integer from 0 to 65535.");
  }
  if (rest.allowedHosts === undefined) {
    if (!LOOPBACK.has(host)) {
      throw new TypeError(
        `serveHttp: options/allowedHosts is required when listening on '${host}', which is not a loopback address.`,
      );
    }
    rest.allowedHosts = [...LOOPBACK_ALLOWED_HOSTS];
  }
  return { host, port, handlerOptions: rest as unknown as HttpOptions };
}

/**
 * The `node:http` request listener over a handler: the bridge `serveHttp` uses, for a host
 * that runs its own Node server. Its failures go to the instance's `onError` when the handler
 * comes from `createHttpHandler`. The host sets the server's timeouts. The bridge reads the
 * body itself: mounted after a body parser, it answers `500` (and reports it) instead of
 * waiting for a body that never comes. The request path must equal the handler's `path`.
 */
export function createNodeListener(
  handler: HttpHandler,
): (req: IncomingMessage, res: ServerResponse) => void {
  if (
    typeof handler !== "object" ||
    handler === null ||
    typeof (handler as Partial<HttpHandler>).fetch !== "function"
  ) {
    throw new TypeError("createNodeListener: handler must be an HttpHandler with fetch.");
  }
  const settings = settingsOfHandler(handler);
  return (req, res) => {
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    void (async () => {
      try {
        // A body already read (a body parser in front of the bridge) would never end here.
        if (!bodyless(req.method ?? "GET") && (req.readableEnded || req.readableDidRead)) {
          throw new Error(
            "createNodeListener: the request body was already read; mount the listener before body parsers.",
          );
        }
        const request = toRequest(req, controller.signal);
        const response =
          request === undefined
            ? new Response("Bad Request", { status: 400 })
            : await handler.fetch(request);
        await writeResponse(req, res, response);
      } catch (error) {
        if (controller.signal.aborted) return;
        const errorId = newErrorId();
        if (settings !== undefined) {
          await reportError(settings, { errorId, error }, "HTTP bridge failed");
        }
        if (res.headersSent) {
          res.end();
          return;
        }
        res.statusCode = 500;
        res.setHeader("connection", "close");
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: `Internal error (errorId ${errorId}).`,
              data: { code: "mcp/internal", errorId },
            },
            id: null,
          }),
        );
      }
    })();
  };
}

export async function serveHttp(
  mcp: LilydeckMcp,
  options?: ServeHttpOptions,
): Promise<{ url: string; close(): Promise<void> }> {
  const { host, port, handlerOptions } = checkServeOptions(options);
  const handler: HttpHandler = createHttpHandler(mcp, handlerOptions);
  const settings = settingsOf(mcp);

  const server = createServer(
    { headersTimeout: HEADERS_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS },
    createNodeListener(handler),
  );

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    await handler.close();
    throw error;
  }
  // An `error` event without a listener ends the process (a failed `accept` under file
  // descriptor exhaustion, say): it is reported and the server keeps listening.
  server.on("error", (error) => {
    if (settings !== undefined) {
      void reportError(settings, { errorId: newErrorId(), error }, "HTTP server failed");
    }
  });
  const address = server.address() as AddressInfo;
  const urlHost = address.family === "IPv6" ? `[${address.address}]` : address.address;
  const path = handlerOptions.path ?? "/mcp";

  let closing: Promise<void> | undefined;
  return {
    url: `http://${host === "localhost" ? host : urlHost}:${address.port}${path}`,
    close() {
      closing ??= (async () => {
        const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
        server.closeIdleConnections();
        // Aborts the exchanges in flight; then nothing is worth waiting for.
        await handler.close();
        server.closeAllConnections();
        await stopped;
      })();
      return closing;
    },
  };
}
