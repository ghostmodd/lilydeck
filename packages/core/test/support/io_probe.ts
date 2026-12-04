/** Stand-ins for code that reaches out; used by the guard tests (D4). */
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

export function probeNetwork(name: string): unknown {
  const target = (globalThis as unknown as Record<string, unknown>)[name];
  if (target === undefined) throw new Error(`no global ${name}`);
  const url = "http://127.0.0.1:1/";
  return /^[A-Z]/.test(name)
    ? new (target as new (u: string) => unknown)(url)
    : (target as (u: string) => unknown)(url);
}

export function probeReadFile(path: string): string {
  return readFileSync(path, "utf8");
}

export function probeReadFileAsync(path: string): Promise<string> {
  return readFile(path, "utf8");
}
