/**
 * An MCP server over stdio with a deck store on disk, a file workspace and hooks.
 *
 * Run (Node 22.18 or newer runs TypeScript directly; the package must be installed):
 *
 *   LILIDECK_DATA=./data/decks LILIDECK_WORKSPACE=./data/files node stdio_with_hooks.ts
 *
 * Standard output belongs to the protocol while serving stdio: every log line goes to
 * standard error. The hooks are the only place where the host sees every call.
 */
import { mkdir } from "node:fs/promises";
import { createLilideckMcp, type Hooks } from "lilideck-mcp";
import { createFileDeckStore, createFileWorkspace, serveStdio } from "lilideck-mcp/node";

const toStderr = (line: string): void => void process.stderr.write(`${line}\n`);

export function createHooks(log: (line: string) => void = toStderr): Hooks {
  return {
    // The only hook that changes a call: reject it, or replace its arguments.
    // `deny` becomes the agent-visible error `mcp/hook-rejected`.
    beforeTool({ tool }) {
      if (tool === "deck_delete") return { deny: "Deleting decks is disabled on this server." };
      return undefined;
    },
    // An observer that sees every call, rejected ones included: an audit log.
    afterTool({ tool, principal, outcome, durationMs }) {
      log(
        JSON.stringify({
          audit: tool,
          principal: principal?.id,
          ok: outcome.ok,
          code: outcome.ok ? undefined : outcome.error.code,
          durationMs,
        }),
      );
    },
    // After a successful write, under the deck's lock: events of one deck arrive in order.
    onDeckChange({ type, deckId, revision }) {
      log(JSON.stringify({ deckChange: type, deckId, revision }));
    },
    // No onError: the default logger already writes every unexpected failure with its
    // `errorId` to standard error. Add one to forward failures to a monitoring service.
  };
}

async function main(): Promise<void> {
  const dataDirectory = process.env.LILIDECK_DATA ?? "./data/decks";
  const workspaceDirectory = process.env.LILIDECK_WORKSPACE ?? "./data/files";
  // The file workspace requires an existing directory; the deck store creates its own.
  await mkdir(workspaceDirectory, { recursive: true });

  const mcp = createLilideckMcp({
    store: createFileDeckStore(dataDirectory),
    workspace: createFileWorkspace(workspaceDirectory),
    hooks: createHooks(),
  });
  const server = serveStdio(mcp);
  const stop = () => void server.close().then(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (import.meta.main) await main();
