/**
 * Parser of the code registry tables in docs/spec/10-diagnostics.md and comparison
 * with `src/diagnostics/codes.ts`. Used by `pnpm check:diagnostics` and its test.
 */
import type { CodeInfo } from "../src/diagnostics/codes.ts";
import type { Severity } from "../src/diagnostics/types.ts";

const SEVERITIES: readonly Severity[] = ["error", "warning", "info"];

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

const isSeparator = (line: string) => /^\|[\s|:-]+\|$/.test(line.trim());

/** Severity implied by the sentence before a table without a severity column. */
function contextSeverity(context: string): Severity | undefined {
  if (/уровень\s+warning/i.test(context)) return "warning";
  if (/уровень\s+info/i.test(context)) return "info";
  if (/^Ошибки/i.test(context.trim())) return "error";
  return undefined;
}

/** Codes of the "Реестр кодов" section with their severities. */
export function parseDiagnosticsSpec(markdown: string): {
  codes: Map<string, CodeInfo>;
  problems: string[];
} {
  const codes = new Map<string, CodeInfo>();
  const problems: string[] = [];
  const start = markdown.indexOf("## Реестр кодов");
  const end = markdown.indexOf("\n## ", start + 1);
  if (start < 0) return { codes, problems: ["Section '## Реестр кодов' not found."] };
  const lines = markdown.slice(start, end < 0 ? undefined : end).split("\n");

  let context = "";
  let header: string[] | undefined;
  for (const line of lines) {
    if (!line.trim().startsWith("|")) {
      header = undefined;
      if (line.trim() !== "") context = line;
      continue;
    }
    if (isSeparator(line)) continue;
    const row = cells(line);
    if (header === undefined) {
      header = row;
      continue;
    }
    const codeCell = row[header.indexOf("Код")] ?? "";
    const code = /`([a-z]+\/[a-z0-9-]+)`/.exec(codeCell)?.[1];
    if (code === undefined) {
      problems.push(`Row without a code: ${line.trim()}`);
      continue;
    }
    const meaning = row[header.indexOf("Смысл")] ?? "";
    const levelColumn = header.indexOf("Уровень");
    let severity: Severity | undefined;
    if (levelColumn >= 0) {
      const level = row[levelColumn] ?? "";
      severity = SEVERITIES.find((s) => s === level);
    } else if (/^info:/.test(meaning)) {
      severity = "info";
    } else {
      severity = contextSeverity(context);
    }
    if (severity === undefined) {
      problems.push(`No severity for ${code}.`);
      continue;
    }
    if (codes.has(code)) problems.push(`Duplicate code in the spec: ${code}.`);
    // "…; для отличий в настройках фигуры — info": a second allowed severity.
    const also = /—\s*(error|warning|info)\b/.exec(meaning)?.[1] as Severity | undefined;
    codes.set(
      code,
      also !== undefined && also !== severity ? { severity, alsoSeverity: also } : { severity },
    );
  }
  return { codes, problems };
}

/** Differences between the spec tables and the registry in code; empty when they agree. */
export function compareRegistries(
  spec: ReadonlyMap<string, CodeInfo>,
  registry: Readonly<Record<string, CodeInfo>>,
): string[] {
  const problems: string[] = [];
  for (const [code, info] of spec) {
    const actual = registry[code];
    if (actual === undefined) {
      problems.push(`${code}: in 10-diagnostics.md but not in codes.ts.`);
      continue;
    }
    if (actual.severity !== info.severity) {
      problems.push(
        `${code}: severity ${actual.severity} in codes.ts, ${info.severity} in the spec.`,
      );
    }
    if (actual.alsoSeverity !== info.alsoSeverity) {
      problems.push(
        `${code}: second severity ${String(actual.alsoSeverity)} in codes.ts, ${String(info.alsoSeverity)} in the spec.`,
      );
    }
  }
  for (const code of Object.keys(registry)) {
    if (!spec.has(code)) problems.push(`${code}: in codes.ts but not in 10-diagnostics.md.`);
  }
  return problems;
}
