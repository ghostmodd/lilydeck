/** `pnpm check:diagnostics`: the registry in codes.ts must equal the tables of 10-diagnostics.md. */
import { readFileSync } from "node:fs";
import { DIAGNOSTIC_CODES } from "../src/diagnostics/codes.ts";
import { compareRegistries, parseDiagnosticsSpec } from "./diagnostics_table.ts";

const specUrl = new URL("../../../docs/spec/10-diagnostics.md", import.meta.url);
const { codes, problems } = parseDiagnosticsSpec(readFileSync(specUrl, "utf8"));
problems.push(...compareRegistries(codes, DIAGNOSTIC_CODES));

if (problems.length > 0) {
  console.error(`check:diagnostics failed (${problems.length}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exitCode = 1;
} else {
  console.log(`check:diagnostics: ${codes.size} codes match docs/spec/10-diagnostics.md.`);
}
