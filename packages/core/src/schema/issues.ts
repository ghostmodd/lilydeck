import type { z } from "zod";
import { isDiagnosticCode, type DiagnosticCode } from "../diagnostics/codes.ts";
import { appendPointer } from "../diagnostics/pointer.ts";
import { diagnostic } from "../diagnostics/result.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import { isRecord } from "./walk.ts";

type Issue = z.core.$ZodIssue;
type Path = readonly PropertyKey[];

/**
 * Maps Zod issues to `schema/*` diagnostics with JSON Pointer paths (10-diagnostics.md):
 *
 * | Zod issue                         | code                   |
 * |-----------------------------------|------------------------|
 * | unrecognized_keys (one per key)   | schema/unknown-field   |
 * | invalid_type, field absent        | schema/missing-field   |
 * | invalid_type, field present       | schema/invalid-type    |
 * | enum/literal: absent / other type / other value | missing / type / value |
 * | unknown discriminator             | missing / type / value by the tag's value |
 * | union without discriminator       | issues of the closest option |
 * | custom with `params.code`         | that code              |
 * | anything else (range, pattern, …) | schema/invalid-value   |
 *
 * `input` is the original document; it decides between missing and wrong-typed fields.
 */
export function issuesToDiagnostics(issues: readonly Issue[], input: unknown): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const issue of issues) mapIssue(issue, [], input, out);
  return out;
}

function lookup(root: unknown, path: Path): { present: boolean; value: unknown } {
  let current: unknown = root;
  for (const key of path) {
    if (Array.isArray(current) && typeof key === "number") {
      if (key < 0 || key >= current.length) return { present: false, value: undefined };
      current = current[key];
    } else if (isRecord(current) && typeof key === "string" && Object.hasOwn(current, key)) {
      current = current[key];
    } else {
      return { present: false, value: undefined };
    }
  }
  return { present: true, value: current };
}

const toPointer = (path: Path): string =>
  appendPointer("", ...path.map((k) => (typeof k === "symbol" ? String(k) : k)));

function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function mapIssue(issue: Issue, prefix: Path, input: unknown, out: Diagnostic[]): void {
  const path: Path = [...prefix, ...issue.path];
  const push = (code: DiagnosticCode, at: Path, message: string, data?: Record<string, unknown>) =>
    out.push(
      diagnostic(
        code,
        message,
        data === undefined ? { path: toPointer(at) } : { path: toPointer(at), data },
      ),
    );

  switch (issue.code) {
    case "unrecognized_keys":
      for (const key of issue.keys) {
        push("schema/unknown-field", [...path, key], `Unknown field "${key}".`, { field: key });
      }
      return;
    case "invalid_type": {
      const found = lookup(input, path);
      if (!found.present) {
        push("schema/missing-field", path, "Required field is missing.", {
          expected: issue.expected,
        });
      } else {
        push(
          "schema/invalid-type",
          path,
          `Expected ${issue.expected}, received ${typeName(found.value)}.`,
          {
            expected: issue.expected,
          },
        );
      }
      return;
    }
    case "invalid_union": {
      const discriminated = issue as Issue & { discriminator?: string; options?: unknown[] };
      if (discriminated.discriminator !== undefined || issue.errors.length === 0) {
        const found = lookup(input, path);
        const expected = discriminated.options;
        if (!found.present) {
          push("schema/missing-field", path, "Required field is missing.", { expected });
        } else if (typeof found.value !== "string") {
          push("schema/invalid-type", path, `Expected string, received ${typeName(found.value)}.`, {
            expected: "string",
          });
        } else {
          push("schema/invalid-value", path, issue.message, { expected });
        }
        return;
      }
      // Plain union (Background, Link): report the option with the fewest issues.
      let best = issue.errors[0] ?? [];
      for (const option of issue.errors) if (option.length < best.length) best = option;
      for (const nested of best) mapIssue(nested, path, input, out);
      return;
    }
    case "invalid_value": {
      // Enum and literal mismatches: absent → missing, other JS type → invalid type.
      const found = lookup(input, path);
      const expected = issue.values;
      if (!found.present) {
        push("schema/missing-field", path, "Required field is missing.", { expected });
      } else if (!expected.some((v) => typeof v === typeof found.value && v !== null)) {
        push("schema/invalid-type", path, `Unexpected ${typeName(found.value)}.`, { expected });
      } else {
        push("schema/invalid-value", path, issue.message, { expected });
      }
      return;
    }
    case "invalid_key":
      push("schema/invalid-value", path, "Invalid key.", { reason: "key" });
      return;
    case "custom": {
      const code = issue.params?.code;
      push(isDiagnosticCode(code) ? code : "schema/invalid-value", path, issue.message);
      return;
    }
    default:
      push("schema/invalid-value", path, issue.message);
  }
}
