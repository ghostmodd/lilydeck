import { defineConfig } from "tsdown";

/**
 * One bundle and one declaration file per public entry point (13-repo.md).
 * Runtime dependencies stay external except `sax`, which is bundled so that
 * `lilideck/import` works in browsers without Node polyfills.
 */
export default defineConfig({
  entry: {
    index: "src/index.ts",
    import: "src/import/index.ts",
    export: "src/export/index.ts",
    render: "src/render/index.ts",
    semantic: "src/semantic/index.ts",
    bundle: "src/bundle/index.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2023",
  dts: true,
  sourcemap: false,
  clean: true,
  outDir: "dist",
  deps: { neverBundle: ["zod", "fflate"], alwaysBundle: ["sax"] },
  // `sax` ships CommonJS with only a `main` field; the neutral platform ignores it otherwise.
  inputOptions: { resolve: { mainFields: ["module", "main"] } },
});
