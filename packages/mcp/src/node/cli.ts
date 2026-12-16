/**
 * Command line (14-mcp.md, "Командная строка"):
 *
 *   lilydeck-mcp [--transport stdio|http] [--workspace <dir>] [--data <dir>]
 *                [--host <addr>] [--port <n>] [--allowed-host <name>]... [--allow-anonymous]
 *
 * Resolves with the exit code once the server has stopped; it never calls `process.exit`.
 * Standard output belongs to the protocol while serving stdio, so everything the CLI says
 * goes to standard error, including the log. Only `--help` and `--version`, which serve
 * nothing, print to standard output and return 0.
 *
 * Exit codes: 0 normal stop (SIGINT, SIGTERM, end of standard input for stdio); 2 invalid
 * arguments or a configuration the server refuses (also `--data` and `--workspace` that are
 * one directory or nested, compared by real path); 1 any other failure to start.
 *
 * `--allow-anonymous` with a `--host` that is not a loopback address prints a warning: the
 * server is reachable from the network without authentication.
 *
 * Decisions beyond the spec:
 * - `--host`, `--port`, `--allowed-host` and `--allow-anonymous` belong to HTTP; with stdio
 *   they are an error, not silently ignored.
 * - Standard input ends the server only for stdio, where it is the transport. A background HTTP
 *   server often starts with standard input closed.
 */
import { realpath, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createLilydeckMcp } from "../create_mcp.ts";
import { PACKAGE_VERSION } from "../options.ts";
import type { LilydeckMcpOptions, Logger } from "../types.ts";
import { createFileDeckStore } from "./file_deck_store.ts";
import { createFileWorkspace, isInside } from "./file_workspace.ts";
import { LOOPBACK, serveHttp } from "./serve_http.ts";
import { serveStdio } from "./serve_stdio.ts";

/** Where the CLI talks and what stops it; the defaults are the process's own. */
export interface CliIo {
  /** Only for `--help` and `--version`. Default: standard output. */
  stdout?: (text: string) => void;
  /** Messages and the log. Default: standard error. */
  stderr?: (text: string) => void;
  /** Aborting it stops the server like SIGINT. */
  signal?: AbortSignal;
}

const USAGE = `Usage: lilydeck-mcp [options]

Options:
  --transport <stdio|http>  Transport (default: stdio).
  --workspace <dir>         Directory for file references and exports. No default.
  --data <dir>              Directory of the deck store on disk. Default: decks in memory.
  --host <addr>             HTTP only: address to listen on (default: 127.0.0.1).
  --port <n>                HTTP only: port (default: 3000).
  --allowed-host <name>     HTTP only: accepted Host name, repeatable.
  --allow-anonymous         HTTP only: serve without authentication (required for http).
  -h, --help                Print this text and exit.
  -v, --version             Print the version and exit.
`;

class UsageError extends Error {}

export async function runCli(
  argv: readonly string[] = process.argv.slice(2),
  io: CliIo = {},
): Promise<number> {
  const stdout = io.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = io.stderr ?? ((text: string) => void process.stderr.write(text));
  try {
    return await run(argv, io, stdout, stderr);
  } catch (error) {
    if (error instanceof UsageError || error instanceof TypeError) {
      stderr(`lilydeck-mcp: ${error.message}\nTry 'lilydeck-mcp --help'.\n`);
      return 2;
    }
    stderr(`lilydeck-mcp: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

async function run(
  argv: readonly string[],
  io: CliIo,
  stdout: (text: string) => void,
  stderr: (text: string) => void,
): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      allowPositionals: false,
      strict: true,
      options: {
        transport: { type: "string" },
        workspace: { type: "string" },
        data: { type: "string" },
        host: { type: "string" },
        port: { type: "string" },
        "allowed-host": { type: "string", multiple: true },
        "allow-anonymous": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }

  if (values.help === true) {
    stdout(USAGE);
    return 0;
  }
  if (values.version === true) {
    stdout(`${PACKAGE_VERSION}\n`);
    return 0;
  }

  const transport = values.transport ?? "stdio";
  if (transport !== "stdio" && transport !== "http") {
    throw new UsageError(`--transport must be 'stdio' or 'http', got '${transport}'.`);
  }
  const httpOnly = [
    ["--host", values.host !== undefined],
    ["--port", values.port !== undefined],
    ["--allowed-host", values["allowed-host"] !== undefined],
    ["--allow-anonymous", values["allow-anonymous"] === true],
  ] as const;
  if (transport === "stdio") {
    const misplaced = httpOnly.find(([, given]) => given);
    if (misplaced !== undefined) {
      throw new UsageError(`${misplaced[0]} is only valid with --transport http.`);
    }
  } else if (values["allow-anonymous"] !== true) {
    throw new UsageError(
      "--transport http requires --allow-anonymous: the command line cannot configure " +
        "authentication. Use createLilydeckMcp and serveHttp in code for a server with auth.",
    );
  }
  let port: number | undefined;
  if (values.port !== undefined) {
    port = /^\d{1,5}$/.test(values.port) ? Number(values.port) : Number.NaN;
    if (!(port >= 0 && port <= 65535)) {
      throw new UsageError(`--port must be an integer from 0 to 65535, got '${values.port}'.`);
    }
  }
  if (values.host === "") throw new UsageError("--host must not be empty.");
  const allowedHosts = values["allowed-host"];
  if (allowedHosts?.some((name) => name === "") === true) {
    throw new UsageError("--allowed-host must not be empty.");
  }
  await requireDirectory("--workspace", values.workspace);
  await requireDirectory("--data", values.data);
  if (values.workspace !== undefined && values.data !== undefined) {
    // Otherwise the store's files would be files of the workspace for the agent.
    const [workspace, data] = await Promise.all([
      realpath(values.workspace),
      realpath(values.data),
    ]);
    if (isInside(workspace, data) || isInside(data, workspace)) {
      throw new UsageError(
        "--data and --workspace must not be the same directory or lie one inside the other.",
      );
    }
  }

  const logger: Logger = {
    debug: () => undefined,
    info: (message, data) => stderr(logLine("info", message, data)),
    warn: (message, data) => stderr(logLine("warn", message, data)),
    error: (message, data) => stderr(logLine("error", message, data)),
  };
  const options: LilydeckMcpOptions = {
    logger,
    ...(values.workspace === undefined ? {} : { workspace: createFileWorkspace(values.workspace) }),
    ...(values.data === undefined ? {} : { store: createFileDeckStore(values.data) }),
  };
  if (values.workspace === undefined) {
    stderr(
      "lilydeck-mcp: no --workspace given: file references are unavailable; " +
        "use base64 arguments and inline exports.\n",
    );
  }
  const mcp = createLilydeckMcp(options);

  if (transport === "stdio") {
    const handle = serveStdio(mcp);
    await untilStopped(io.signal, process.stdin);
    await handle.close();
    return 0;
  }
  const server = await serveHttp(mcp, {
    allowAnonymous: true,
    ...(values.host === undefined ? {} : { host: values.host }),
    ...(port === undefined ? {} : { port }),
    ...(allowedHosts === undefined ? {} : { allowedHosts }),
  });
  stderr(`lilydeck-mcp: listening on ${server.url}\n`);
  if (values.host !== undefined && !LOOPBACK.has(values.host)) {
    stderr(
      `lilydeck-mcp: warning: listening on '${values.host}' with --allow-anonymous: the server ` +
        "is reachable from the network without authentication.\n",
    );
  }
  await untilStopped(io.signal);
  await server.close();
  return 0;
}

async function requireDirectory(flag: string, path: string | undefined): Promise<void> {
  if (path === undefined) return;
  if (path === "") throw new UsageError(`${flag} must not be empty.`);
  const info = await stat(path).catch(() => undefined);
  if (info === undefined) throw new UsageError(`${flag}: '${path}' does not exist.`);
  if (!info.isDirectory()) throw new UsageError(`${flag}: '${path}' is not a directory.`);
}

function logLine(level: string, message: string, data: Record<string, unknown> | undefined) {
  let tail = "";
  if (data !== undefined) {
    try {
      // An Error has no enumerable own fields: it would be logged as {}.
      tail = ` ${JSON.stringify(data, (_key, value: unknown) =>
        value instanceof Error
          ? { name: value.name, message: value.message, stack: value.stack }
          : value,
      )}`;
    } catch {
      tail = " [unserializable data]";
    }
  }
  return `lilydeck-mcp ${level}: ${message}${tail}\n`;
}

/** Resolves on SIGINT, SIGTERM, an abort of `signal`, or the end of `stdin` when given. */
function untilStopped(
  signal: AbortSignal | undefined,
  stdin?: NodeJS.ReadableStream,
): Promise<void> {
  return new Promise((done) => {
    const finish = () => {
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      stdin?.off("end", finish);
      stdin?.off("close", finish);
      signal?.removeEventListener("abort", finish);
      done();
    };
    process.once("SIGINT", finish);
    process.once("SIGTERM", finish);
    stdin?.once("end", finish);
    stdin?.once("close", finish);
    if (signal?.aborted === true) finish();
    else signal?.addEventListener("abort", finish, { once: true });
  });
}
