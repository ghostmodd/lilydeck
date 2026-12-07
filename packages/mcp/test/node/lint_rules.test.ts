/**
 * 13-repo.md, "Правила пакета packages/mcp", and 14-mcp.md, "Сборка": the linter rejects a
 * Node module outside src/node/ and an internal module of the core in the package. Each
 * case lints a virtual file at the given path with the repository's ESLint config.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const eslint = new ESLint({ cwd: root });

const GUARDS = new Set([
  "no-restricted-imports",
  "no-restricted-globals",
  "no-restricted-syntax",
  "no-eval",
  "no-implied-eval",
  "no-new-func",
]);

async function restrictedMessages(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${root}${filePath}` });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId !== null && GUARDS.has(m.ruleId))
    .map((m) => m.ruleId ?? "");
}

const SRC = "packages/mcp/src";

const rejected: [string, string, string][] = [
  [
    "node: module in the root entry",
    `${SRC}/x.ts`,
    'import { readFile } from "node:fs/promises";\nexport const x = readFile;\n',
  ],
  [
    "bare Node module in a tool",
    `${SRC}/tools/x.ts`,
    'import path from "path";\nexport const x = path;\n',
  ],
  [
    "Node module in src/http",
    `${SRC}/http/x.ts`,
    'import { createServer } from "node:http";\nexport const x = createServer;\n',
  ],
  ["Buffer global outside src/node", `${SRC}/pipeline/x.ts`, "export const x = Buffer.from([]);\n"],
  ["process global outside src/node", `${SRC}/x.ts`, "export const x = process.env;\n"],
  [
    "core internals by package path",
    `${SRC}/x.ts`,
    'import { validate } from "lilideck/src/validate.ts";\nexport const x = validate;\n',
  ],
  [
    "core by relative path",
    `${SRC}/x.ts`,
    'import { validate } from "../../core/src/validate.ts";\nexport const x = validate;\n',
  ],
  [
    "core by relative path from src/node",
    `${SRC}/node/x.ts`,
    'import { validate } from "../../../core/src/index.ts";\nexport const x = validate;\n',
  ],
  [
    "client SDK in src",
    `${SRC}/x.ts`,
    'import { Client } from "@modelcontextprotocol/client";\nexport const x = Client;\n',
  ],
  [
    "client SDK in src/node",
    `${SRC}/node/x.ts`,
    'import { Client } from "@modelcontextprotocol/client";\nexport const x = Client;\n',
  ],
  [
    "server stdio outside src/node",
    `${SRC}/x.ts`,
    'import { serveStdio } from "@modelcontextprotocol/server/stdio";\nexport const x = serveStdio;\n',
  ],
  [
    "server stdio in src/http",
    `${SRC}/http/x.ts`,
    'import { serveStdio } from "@modelcontextprotocol/server/stdio";\nexport const x = serveStdio;\n',
  ],
  ["root importing src/node", `${SRC}/index.ts`, 'export { runCli } from "./node/cli.ts";\n'],
  [
    "tool importing src/http",
    `${SRC}/tools/x.ts`,
    'import { createHttpHandler } from "../http/index.ts";\nexport const x = createHttpHandler;\n',
  ],
  [
    "src/http importing src/node",
    `${SRC}/http/x.ts`,
    'import { serveHttp } from "../node/serve_http.ts";\nexport const x = serveHttp;\n',
  ],
  [
    "dynamic import of a Node module",
    `${SRC}/tools/x.ts`,
    'export const x = () => import("node:fs");\n',
  ],
  [
    "dynamic import of a bare Node module in src/http",
    `${SRC}/http/x.ts`,
    'export const x = () => import("fs");\n',
  ],
  [
    "dynamic import of src/node",
    `${SRC}/tools/x.ts`,
    'export const x = () => import("../node/cli.ts");\n',
  ],
  [
    "dynamic import of core internals from src/node",
    `${SRC}/node/x.ts`,
    'export const x = () => import("lilideck/src/validate.ts");\n',
  ],
  ["globalThis.process", `${SRC}/tools/x.ts`, "export const x = globalThis.process.env;\n"],
  ['globalThis["Buffer"]', `${SRC}/pipeline/x.ts`, 'export const x = globalThis["Buffer"];\n'],
  [
    "a cast globalThis",
    `${SRC}/pipeline/x.ts`,
    'export const x = (globalThis as Record<string, unknown>)["process"];\n',
  ],
  ["self.process", `${SRC}/http/x.ts`, "export const x = self.process;\n"],
  ["window.Buffer", `${SRC}/x.ts`, "export const x = window.Buffer;\n"],
  ["globalThis.require", `${SRC}/x.ts`, 'export const x = globalThis.require("fs");\n'],
  [
    "lilideck-mcp/node from a tool",
    `${SRC}/tools/x.ts`,
    'import { runCli } from "lilideck-mcp/node";\nexport const x = runCli;\n',
  ],
  [
    "lilideck-mcp/node from src/http",
    `${SRC}/http/x.ts`,
    'import { serveHttp } from "lilideck-mcp/node";\nexport const x = serveHttp;\n',
  ],
  [
    "lilideck-mcp/http from a tool",
    `${SRC}/tools/x.ts`,
    'import { createHttpHandler } from "lilideck-mcp/http";\nexport const x = createHttpHandler;\n',
  ],
  ["export * from a Node module", `${SRC}/tools/x.ts`, 'export * from "node:fs";\n'],
  [
    "re-export from src/node",
    `${SRC}/tools/x.ts`,
    'export { serveHttp } from "../node/serve_http.ts";\n',
  ],
  [
    ".mts file with a Node module",
    `${SRC}/tools/x.mts`,
    'import fs from "node:fs";\nexport const x = fs;\n',
  ],
  [".cts file with a Node global", `${SRC}/http/x.cts`, "export const x = process.env;\n"],
  [
    ".mts file in src/node with core internals",
    `${SRC}/node/x.mts`,
    'import { validate } from "lilideck/src/validate.ts";\nexport const x = validate;\n',
  ],
];

// Bypasses found by the second security review: the global object under another name or
// through another expression, code from strings, and specifiers the directory rules miss.
const CLI = `${root}${SRC}/node/cli.ts`;
rejected.push(
  ["globalThis[`process`]", `${SRC}/tools/x.ts`, "export const x = globalThis[`process`].env;\n"],
  [
    "Reflect.get(globalThis, 'Buffer')",
    `${SRC}/tools/x.ts`,
    "export const x = Reflect.get(globalThis, 'Buffer');\n",
  ],
  [
    "const { process: p } = globalThis",
    `${SRC}/tools/x.ts`,
    "const { process: p } = globalThis as unknown as { process: { env: unknown } };\nexport const x = p.env;\n",
  ],
  [
    "const g = globalThis",
    `${SRC}/pipeline/x.ts`,
    "const g: Record<string, unknown> = globalThis;\nexport const x = g.process;\n",
  ],
  [
    "(0, globalThis).process",
    `${SRC}/http/x.ts`,
    "export const x = (0, globalThis as unknown as Record<string, unknown>).process;\n",
  ],
  ["self alone", `${SRC}/x.ts`, "export const x = self;\n"],
  ["window alone", `${SRC}/http/x.ts`, "export const x = window;\n"],
  ["global alone", `${SRC}/tools/x.ts`, "export const x = global;\n"],
  [
    "new Function('return process')()",
    `${SRC}/tools/x.ts`,
    "export const x = new Function('return process')();\n",
  ],
  [
    "Function('return process')()",
    `${SRC}/http/x.ts`,
    "export const x = Function('return process')();\n",
  ],
  ["eval", `${SRC}/x.ts`, "export const x = eval('process');\n"],
  ["setTimeout with a string", `${SRC}/x.ts`, "setTimeout('process.exit()', 0);\n"],
  [
    "absolute import of src/node/cli.ts",
    `${SRC}/tools/x.ts`,
    `import { runCli } from "${CLI}";\nexport const x = runCli;\n`,
  ],
  [
    "file: import of src/node/cli.ts",
    `${SRC}/tools/x.ts`,
    `import { runCli } from "file://${CLI}";\nexport const x = runCli;\n`,
  ],
  [
    "percent-encoded import of src/node",
    `${SRC}/tools/x.ts`,
    'import { runCli } from "../no%64e/cli.ts";\nexport const x = runCli;\n',
  ],
  [
    "data: import",
    `${SRC}/http/x.ts`,
    'import x from "data:text/javascript,export default 1";\nexport { x };\n',
  ],
  [
    "absolute import of core internals from src/node",
    `${SRC}/node/x.ts`,
    `import { validate } from "${root}packages/core/src/validate.ts";\nexport const x = validate;\n`,
  ],
  [
    ".js file with a Node module",
    `${SRC}/tools/x.js`,
    'import fs from "node:fs";\nexport const x = fs;\n',
  ],
  [".mjs file with a Node global", `${SRC}/x.mjs`, "export const x = process.env;\n"],
  [".cjs file with the global object", `${SRC}/http/x.cjs`, "exports.x = globalThis;\n"],
);

const allowed: [string, string, string][] = [
  [
    "public entry points of the core",
    `${SRC}/x.ts`,
    'import { outline } from "lilideck";\nimport { apply } from "lilideck/semantic";\nexport const x = [outline, apply];\n',
  ],
  [
    "core JSON Schema",
    `${SRC}/x.ts`,
    'import ops from "lilideck/schema/ops-0.1.json" with { type: "json" };\nexport const x = ops;\n',
  ],
  [
    "server SDK root",
    `${SRC}/x.ts`,
    'import { Server } from "@modelcontextprotocol/server";\nexport const x = Server;\n',
  ],
  [
    "src/http importing package modules",
    `${SRC}/http/x.ts`,
    'import type { LilideckMcp } from "../types.ts";\nexport type X = LilideckMcp;\n',
  ],
  [
    "Node modules and globals in src/node",
    `${SRC}/node/x.ts`,
    'import { readFile } from "node:fs/promises";\nexport const x = [readFile, process.argv, Buffer.alloc(1)];\n',
  ],
  [
    "server stdio in src/node",
    `${SRC}/node/x.ts`,
    'import { serveStdio } from "@modelcontextprotocol/server/stdio";\nexport const x = serveStdio;\n',
  ],
  [
    "src/node importing src/http",
    `${SRC}/node/x.ts`,
    'import { createHttpHandler } from "../http/index.ts";\nexport const x = createHttpHandler;\n',
  ],
  [
    "tests may use the client and Node",
    "packages/mcp/test/x.test.ts",
    'import { Client } from "@modelcontextprotocol/client";\nimport { readFileSync } from "node:fs";\nexport const x = [Client, readFileSync];\n',
  ],
  [
    "bare isomorphic globals",
    `${SRC}/x.ts`,
    "export const x = [crypto.randomUUID(), atob(''), new TextEncoder()];\n",
  ],
  ["the global object in src/node", `${SRC}/node/x.ts`, "export const x = globalThis.process;\n"],
];

/** Every file under `dir`, relative to it. */
function filesUnder(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(dir, `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  );
}

describe("lint rules of packages/mcp", () => {
  it("src/ holds TypeScript only", () => {
    const files = filesUnder(`${root}${SRC}`);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => !/\.ts$/.test(file) || /\.d\.ts$/.test(file))).toEqual([]);
  });

  it.each(rejected)("rejects %s", async (_name, file, code) => {
    expect(await restrictedMessages(file, code)).not.toEqual([]);
  });

  it.each(allowed)("allows %s", async (_name, file, code) => {
    expect(await restrictedMessages(file, code)).toEqual([]);
  });
});
