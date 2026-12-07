/**
 * 14-mcp.md, "Сборка": the built `lilideck-mcp` and `lilideck-mcp/http` contain no `node:`
 * imports, and every entry point imports in Node. The package is built with its tsdown
 * config into `.vitest/built` inside the package (git-ignored), so that the bundles resolve
 * their dependencies from the package's node_modules.
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "tsdown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const dist = join(packageRoot, ".vitest", "built");

beforeAll(async () => {
  await build({
    config: join(packageRoot, "tsdown.config.ts"),
    cwd: packageRoot,
    outDir: dist,
    dts: false,
    clean: true,
    logLevel: "silent",
  });
}, 120_000);

afterAll(() => rmSync(dist, { recursive: true, force: true }));

/** Relative chunk imports: static, side-effect and dynamic (`import("./chunk.js")`). */
const CHUNK = /(?:\bfrom|\bimport)\s*\(?\s*["']\.\/([^"']+\.js)["']/g;

/** Entry file and every chunk reachable through relative imports. */
function closure(entry: string): Map<string, string> {
  const seen = new Map<string, string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    const source = readFileSync(join(dist, file), "utf8");
    seen.set(file, source);
    for (const match of source.matchAll(CHUNK)) {
      queue.push(match[1] as string);
    }
  }
  return seen;
}

/** Bare specifiers of static imports, re-exports and dynamic imports, e.g. `zod`. */
const IMPORTS = [
  /^\s*(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/gm,
  /^\s*import\s*["']([^"']+)["']/gm,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];

function externals(files: Map<string, string>): Set<string> {
  const found = new Set<string>();
  for (const source of files.values()) {
    for (const pattern of IMPORTS) {
      for (const match of source.matchAll(pattern)) {
        if (!(match[1] as string).startsWith(".")) found.add(match[1] as string);
      }
    }
  }
  return found;
}

describe("built package", () => {
  it("follows static, side-effect and dynamic chunk imports", () => {
    const source = `import { a } from "./a.js";\nimport "./b.js";\nconst c = await import("./c.js");\nexport * from './d.js';`;
    expect([...source.matchAll(CHUNK)].map((match) => match[1])).toEqual([
      "a.js",
      "b.js",
      "c.js",
      "d.js",
    ]);
  });

  it.each(["index.js", "http.js"])(
    "%s imports no Node module and inlines the core schemas",
    (entry) => {
      const imports = [...externals(closure(entry))];
      expect(imports.filter((name) => name.startsWith("node:"))).toEqual([]);
      const allowed =
        /^(lilideck(\/(import|export|render|semantic|bundle))?|zod|@modelcontextprotocol\/server)$/;
      expect(imports.filter((name) => !allowed.test(name))).toEqual([]);
    },
  );

  it.each(["index.js", "http.js", "node.js"])("%s imports in Node", async (entry) => {
    const module = (await import(pathToFileURL(join(dist, entry)).href)) as Record<string, unknown>;
    expect(Object.keys(module).length).toBeGreaterThan(0);
  });

  it("exports what the spec lists per entry point", async () => {
    const root = (await import(pathToFileURL(join(dist, "index.js")).href)) as Record<
      string,
      unknown
    >;
    for (const name of [
      "createLilideckMcp",
      "createMemoryDeckStore",
      "ToolError",
      "ownerPolicy",
      "TOOL_NAMES",
      "MCP_ERROR_CODES",
    ]) {
      expect(root[name], name).toBeDefined();
    }
    const http = (await import(pathToFileURL(join(dist, "http.js")).href)) as Record<
      string,
      unknown
    >;
    expect(http.createHttpHandler).toBeTypeOf("function");
    // A host writes its verifier without importing the SDK.
    expect(http.OAuthError).toBeTypeOf("function");
    expect(http.OAuthErrorCode).toMatchObject({ InvalidToken: "invalid_token" });
    const node = (await import(pathToFileURL(join(dist, "node.js")).href)) as Record<
      string,
      unknown
    >;
    for (const name of [
      "createFileDeckStore",
      "createFileWorkspace",
      "serveStdio",
      "serveHttp",
      "createNodeListener",
      "runCli",
    ]) {
      expect(node[name], name).toBeTypeOf("function");
    }
  });

  it("entry points share one module graph: instances and errors cross them", async () => {
    type Built = Record<string, (...args: never[]) => never>;
    const load = async (entry: string) =>
      (await import(pathToFileURL(join(dist, entry)).href)) as Built;
    const [root, http, node] = await Promise.all([
      load("index.js"),
      load("http.js"),
      load("node.js"),
    ]);
    const ToolError = root.ToolError as unknown as new (code: string, message: string) => Error;
    const createLilideckMcp = root.createLilideckMcp as unknown as (options?: unknown) => object;
    const createHttpHandler = http.createHttpHandler as unknown as (
      mcp: object,
      options: unknown,
    ) => { fetch(request: Request): Promise<Response>; close(): Promise<void> };
    const serveHttp = node.serveHttp as unknown as (
      mcp: object,
      options: unknown,
    ) => Promise<{ url: string; close(): Promise<void> }>;

    const post = (url: string, body: unknown) =>
      new Request(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify(body),
      });

    // createHttpHandler of the built http entry accepts an instance of the built root entry.
    const handler = createHttpHandler(createLilideckMcp(), {
      allowedHosts: ["localhost"],
      allowAnonymous: true,
    });
    try {
      const listed = await handler.fetch(
        post("http://localhost/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }),
      );
      expect(listed.status).toBe(200);
      expect((await listed.json()).result.tools).toHaveLength(12);
    } finally {
      await handler.close();
    }

    // A ToolError of the built root entry, thrown by a hook, is recognised by a server
    // started through the built node entry: the agent gets its host/ code.
    const mcp = createLilideckMcp({
      hooks: {
        beforeTool: () => {
          throw new ToolError("host/quota", "Quota exceeded.");
        },
      },
    });
    const served = await serveHttp(mcp, { port: 0, allowAnonymous: true });
    try {
      const response = await fetch(
        post(served.url, {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "template_describe", arguments: {} },
        }),
      );
      const result = (await response.json()).result as {
        isError?: boolean;
        content: { text: string }[];
      };
      expect(result.isError).toBe(true);
      expect(JSON.parse(result.content[0]?.text ?? "{}").error).toMatchObject({
        code: "host/quota",
        message: "Quota exceeded.",
      });
    } finally {
      await served.close();
    }
  });

  it("builds the executable with a shebang", () => {
    expect(readFileSync(join(dist, "bin.js"), "utf8").startsWith("#!/usr/bin/env node\n")).toBe(
      true,
    );
  });
});
