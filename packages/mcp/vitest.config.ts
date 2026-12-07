import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Node tests of the server (11-testing.md, 14-mcp.md "Критерии приёмки"). Tool tests talk
 * to the server through the real protocol client (`test/support/harness.ts`); tests under
 * `test/node` build the package or lint virtual files. The examples import the package by
 * name; the aliases point those names at the sources, so no build is needed (the same map
 * is in `tsconfig.node.json`).
 */
export default defineConfig({
  resolve: {
    alias: [
      { find: /^lilideck-mcp$/, replacement: source("./src/index.ts") },
      { find: /^lilideck-mcp\/http$/, replacement: source("./src/http/index.ts") },
      { find: /^lilideck-mcp\/node$/, replacement: source("./src/node/index.ts") },
    ],
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 20_000,
  },
});
