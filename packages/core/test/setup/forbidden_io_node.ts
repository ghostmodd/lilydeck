/**
 * D4, Node side: code under `src/` never reads the disk, opens sockets or spawns processes.
 *
 * Tests under `test/node` legitimately read fixtures, and Vitest itself uses `node:fs`. So the
 * functions are not removed: each export of the I/O modules is wrapped, and a call is refused
 * only when its direct caller (first non-internal stack frame) is under `packages/core/src/`.
 * A static import of a Node module from `src/` is separately refused at resolution time by
 * the Vite plugin in vitest.config.ts.
 */
import childProcess from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import module from "node:module";
import net from "node:net";
import tls from "node:tls";
import { forbid } from "./forbidden_io.ts";

/** Stack frames that may not perform I/O. Tests of the guard add their own probe file. */
const FORBIDDEN_FRAMES: RegExp[] = [/[\\/]packages[\\/]core[\\/]src[\\/]/];

/** Registers an extra forbidden frame pattern; returns the function that removes it. */
export function forbidCallersMatching(pattern: RegExp): () => void {
  FORBIDDEN_FRAMES.push(pattern);
  return () => {
    FORBIDDEN_FRAMES.splice(FORBIDDEN_FRAMES.indexOf(pattern), 1);
  };
}

/**
 * True when the code that called the wrapped function is forbidden: the first stack frame that
 * is neither this file nor a Node internal. Tooling (Vite, Vitest, `require` resolution of a
 * dependency) is a different caller even when a `src/` module is further down the stack.
 */
function callerIsForbidden(): boolean {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 100;
  const stack = new Error().stack ?? "";
  Error.stackTraceLimit = limit;
  const caller = stack
    .split("\n")
    .slice(1)
    .find(
      (line) => !line.includes("forbidden_io_node.ts") && !/\(?node:/.test(line.trim().slice(3)),
    );
  return caller !== undefined && FORBIDDEN_FRAMES.some((frame) => frame.test(caller));
}

const wrapped = new WeakSet<object>();

/** Wraps every function-valued own property of `target`; `label` names the module. */
function guard(target: Record<string, unknown>, label: string): void {
  if (wrapped.has(target)) return;
  wrapped.add(target);
  for (const key of Object.keys(target)) {
    const original = target[key];
    if (typeof original !== "function" || /^[A-Z]/.test(key)) continue;
    const replacement = function (this: unknown, ...args: unknown[]): unknown {
      if (callerIsForbidden()) forbid(`${label}.${key}() from src/`);
      return Reflect.apply(original, this, args);
    };
    Object.assign(replacement, original); // keeps `realpathSync.native` and promisify hooks
    Object.defineProperty(replacement, "name", { value: key });
    try {
      target[key] = replacement;
    } catch {
      // A read-only export stays unguarded; the resolve-time check still covers its import.
    }
  }
}

for (const [label, target] of Object.entries({
  fs,
  "fs/promises": fsPromises,
  "fs.promises": fs.promises,
  net,
  tls,
  http,
  https,
  http2,
  dns,
  child_process: childProcess,
})) {
  guard(target as unknown as Record<string, unknown>, `node:${label}`);
}

// Named imports of the builtins (`import { readFileSync } from "node:fs"`) are live bindings
// that follow the patched default export only after a sync.
module.syncBuiltinESMExports();
