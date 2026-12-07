import { defineConfig } from "tsdown";

/**
 * One bundle and one declaration file per public entry point (13-repo.md), plus the
 * executable. Runtime dependencies (`lilideck`, `@modelcontextprotocol/server`, `zod`)
 * stay external; the core's JSON Schemas are inlined so that `schema_get` needs no file
 * access (14-mcp.md, `schema_get`). Node modules are only reachable from `src/node/`.
 */
export default defineConfig({
  entry: {
    index: "src/index.ts",
    http: "src/http/index.ts",
    node: "src/node/index.ts",
    bin: "src/node/bin.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2023",
  dts: true,
  sourcemap: false,
  clean: true,
  outDir: "dist",
  deps: {
    neverBundle: [
      /^node:/,
      /^@modelcontextprotocol\/server(\/|$)/,
      "zod",
      /^lilideck\/(?!schema\/)/,
      "lilideck",
    ],
    alwaysBundle: [/^lilideck\/schema\/.+\.json$/],
  },
});
