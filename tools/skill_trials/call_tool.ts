/**
 * Calls one tool of the built `lilydeck-mcp` server over stdio and prints the result: the
 * hands of a trial agent that has no MCP client of its own (see README.md).
 *
 *   node call_tool.ts --list                  server instructions, tools and their schemas
 *   node call_tool.ts <tool> '<json args>'    arguments as a JSON string
 *   node call_tool.ts <tool> @args.json       arguments from a file
 *
 * Decks persist in `$LILYDECK_TRIAL_HOME/data`, files live in `$LILYDECK_TRIAL_HOME/files`,
 * so every trial gets its own home. Exit code 1: the tool returned an error result.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../../packages/mcp/dist/bin.js", import.meta.url));

const home = process.env.LILYDECK_TRIAL_HOME;
const [tool, rawArgs] = process.argv.slice(2);
if (home === undefined || tool === undefined) {
  console.error(
    "usage: LILYDECK_TRIAL_HOME=<dir> node call_tool.ts --list | <tool> '<json>' | <tool> @file",
  );
  process.exit(2);
}
mkdirSync(join(home, "data"), { recursive: true });
mkdirSync(join(home, "files"), { recursive: true });

let args: unknown = {};
if (tool !== "--list" && rawArgs !== undefined) {
  const text = rawArgs.startsWith("@") ? readFileSync(rawArgs.slice(1), "utf8") : rawArgs;
  try {
    args = JSON.parse(text);
  } catch (error) {
    console.error(`The arguments are not valid JSON: ${(error as Error).message}`);
    process.exit(2);
  }
}

interface Message {
  id?: number;
  error?: unknown;
  result?: {
    instructions?: string;
    tools?: { name: string; title: string; description: string; inputSchema: unknown }[];
    content?: { type: string; text?: string }[];
    isError?: boolean;
  };
}

const server = spawn(
  process.execPath,
  [BIN, "--data", join(home, "data"), "--workspace", join(home, "files")],
  { stdio: ["pipe", "pipe", "inherit"] },
);
const send = (message: object) => server.stdin.write(`${JSON.stringify(message)}\n`);
send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "skill-trial", version: "1" },
  },
});

function print(message: Message, instructions: string): void {
  if (message.error !== undefined || message.result === undefined) {
    console.log(JSON.stringify({ protocolError: message.error }, null, 1));
    process.exitCode = 1;
    return;
  }
  if (tool === "--list") {
    console.log(`# Server instructions\n${instructions}\n`);
    for (const listed of message.result.tools ?? []) {
      console.log(`# ${listed.name} — ${listed.title}\n${listed.description}`);
      console.log(`${JSON.stringify(listed.inputSchema)}\n`);
    }
    return;
  }
  for (const block of message.result.content ?? []) {
    if (block.type !== "text" || block.text === undefined) {
      console.log(`[${block.type} block]`);
      continue;
    }
    let text = block.text;
    try {
      text = JSON.stringify(JSON.parse(block.text), null, 1);
    } catch {
      // Not JSON: slide_render returns HTML.
    }
    console.log(text);
  }
  if (message.result.isError === true) process.exitCode = 1;
}

let buffer = "";
let instructions = "";
server.stdout.on("data", (chunk: Buffer) => {
  buffer += chunk.toString("utf8");
  for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (line.trim() === "") continue;
    const message = JSON.parse(line) as Message;
    if (message.id === 1) {
      instructions = message.result?.instructions ?? "";
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send(
        tool === "--list"
          ? { jsonrpc: "2.0", id: 2, method: "tools/list" }
          : {
              jsonrpc: "2.0",
              id: 2,
              method: "tools/call",
              params: { name: tool, arguments: args },
            },
      );
    } else if (message.id === 2) {
      print(message, instructions);
      server.kill();
    }
  }
});
server.on("exit", () => process.exit());
