import { builtinModules } from "node:module";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, type Plugin } from "vitest/config";

/**
 * Three projects (11-testing.md):
 * - node: every core test, plus Node-only tests under test/node (linter, scripts);
 * - browser: the isomorphic tests (everything except test/node and test/fuzz) in Chromium;
 * - fuzz: property and fuzz runs; the budget is FUZZ_RUNS (number of runs per property).
 */
/**
 * D4: a module under `src/` that imports a Node builtin fails to load in the node project,
 * with a message naming the importer. (The browser project already cannot resolve them.)
 * Runtime calls are covered by test/setup/forbidden_io_node.ts.
 */
const forbidNodeImportsInSrc: Plugin = {
  name: "lilideck:no-node-imports-in-src",
  enforce: "pre",
  resolveId(source, importer) {
    if (importer === undefined || !/[\\/]packages[\\/]core[\\/]src[\\/]/.test(importer))
      return null;
    const bare = source.replace(/^node:/, "").split("/")[0] ?? "";
    if (source.startsWith("node:") || builtinModules.includes(bare)) {
      throw new Error(`core source must not import Node module '${source}' (${importer})`);
    }
    return null;
  },
};

const isomorphicTests = ["src/**/*.test.ts", "test/**/*.test.ts"];
const nodeOnlyTests = ["test/node/**", "test/fuzz/**"];

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [forbidNodeImportsInSrc],
        test: {
          name: "node",
          environment: "node",
          setupFiles: ["test/setup/forbidden_io.ts", "test/setup/forbidden_io_node.ts"],
          include: [...isomorphicTests],
          exclude: ["test/fuzz/**", "test/browser/**"],
        },
      },
      {
        define: { __REQUIRE_REFERENCES__: JSON.stringify(process.env.CI === "true") },
        test: {
          name: "browser",
          setupFiles: ["test/setup/forbidden_io.ts"],
          globalSetup: ["test/setup/build_dist.ts"],
          include: [...isomorphicTests],
          exclude: [...nodeOnlyTests],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
      {
        test: {
          name: "fuzz",
          environment: "node",
          include: ["test/fuzz/**/*.test.ts"],
          testTimeout: 0,
        },
      },
    ],
  },
});
