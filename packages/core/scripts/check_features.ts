/** `pnpm check:features`: every feature folder is complete and registered everywhere. */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validate } from "../src/validate.ts";
import { checkFeatures, type FileView } from "./feature_completeness.ts";

const disk: FileView = {
  list: (path) =>
    existsSync(path) && statSync(path).isDirectory() ? readdirSync(path) : undefined,
  read: (path) =>
    existsSync(path) && statSync(path).isFile() ? readFileSync(path, "utf8") : undefined,
  isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
};

const { features, problems } = checkFeatures(disk, {
  src: fileURLToPath(new URL("../src", import.meta.url)),
  specFeatures: fileURLToPath(new URL("../../../docs/spec/features", import.meta.url)),
  validateDeck(json) {
    try {
      const result = validate(JSON.parse(json));
      return result.diagnostics
        .filter((d) => d.severity === "error")
        .map((d) => `${d.code} at ${d.path ?? ""}`);
    } catch (error) {
      return [`invalid JSON (${String(error)})`];
    }
  },
});

if (problems.length > 0) {
  console.error(`check:features failed (${problems.length}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exitCode = 1;
} else {
  console.log(`check:features: ${features.join(", ")} complete.`);
}
