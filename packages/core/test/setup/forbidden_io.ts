/**
 * D4 / 08-security.md: the core never touches the network. Every test, in Node and in the
 * browser, runs with the network entry points replaced by stubs that throw and record the
 * attempt. A recorded attempt fails the test in `afterEach` even when the code under test
 * swallowed the exception (the core never throws on input, so a catch-all is plausible).
 *
 * A test that probes the guard itself takes the records with `takeViolations()`.
 */
import { afterEach } from "vitest";

/** Entry points that reach the network, where present in the runtime. */
const NETWORK_GLOBALS = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts"];

const KEY = Symbol.for("lilideck.forbidden_io.violations");
type Store = { [KEY]?: string[] };
const store = globalThis as Store;
const violations: string[] = (store[KEY] ??= []);

/** Records an attempt and throws; the throw is what a careless caller sees. */
export function forbid(what: string): never {
  violations.push(what);
  throw new Error(`lilideck tests: ${what} is forbidden (core touches no network or disk)`);
}

/** Returns and clears the recorded attempts. For tests of the guard only. */
export function takeViolations(): string[] {
  return violations.splice(0, violations.length);
}

for (const name of NETWORK_GLOBALS) {
  if (!(name in globalThis)) continue;
  const isClass = /^[A-Z]/.test(name);
  const stub = isClass
    ? class {
        constructor() {
          forbid(`${name}()`);
        }
      }
    : () => forbid(`${name}()`);
  Object.defineProperty(globalThis, name, { value: stub, configurable: true, writable: true });
}

afterEach(() => {
  const found = takeViolations();
  if (found.length > 0) {
    throw new Error(`forbidden I/O attempted during the test: ${found.join(", ")}`);
  }
});
