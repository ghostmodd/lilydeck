/**
 * Browser project, global setup: builds the package with the repository's tsdown config into
 * `.vitest/built/` (git-ignored) so a browser test can load the BUILT entry points, not the
 * sources (V10: sax bundled into `lilydeck/import` works in a browser).
 */
import { fileURLToPath } from "node:url";
import { build } from "tsdown";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));

export async function setup(): Promise<void> {
  await build({
    config: fileURLToPath(new URL("tsdown.config.ts", `file://${packageRoot}`)),
    cwd: packageRoot,
    outDir: `${packageRoot}.vitest/built`,
    dts: false,
    clean: true,
    logLevel: "silent",
  });
}
