/** `pnpm gen:schema`: writes packages/core/schema/*.json from the Zod schemas. */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderJsonSchemas } from "./json_schemas.ts";

const outDir = fileURLToPath(new URL("../schema/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const files = renderJsonSchemas();
for (const stale of readdirSync(outDir)) {
  if (stale.endsWith(".json") && !files.has(stale)) rmSync(new URL(stale, `file://${outDir}`));
}
for (const [name, content] of files) {
  writeFileSync(new URL(name, `file://${outDir}`), content);
  console.log(`schema/${name}`);
}
