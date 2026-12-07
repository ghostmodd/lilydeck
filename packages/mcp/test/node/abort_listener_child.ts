/**
 * Run by `abort_listener.test.ts` in a child process with `--expose-gc` (Node strips the
 * types). A `beforeTool` hook leaves a persistent `abort` listener on `context.signal` that
 * holds a payload; the client cancels each call without a reason (the SDK then aborts with
 * the default reason). After the calls the payloads must be collectable. Prints one JSON
 * line: calls, listeners fired, payloads collected.
 */
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createLilideckMcp } from "../../src/create_mcp.ts";

const gc = (globalThis as { gc?: () => void }).gc;
if (gc === undefined) throw new Error("Run with --expose-gc.");

const CALLS = 40;
let fired = 0;
let collected = 0;
const registry = new FinalizationRegistry(() => collected++);
let requestId: string | number | undefined;
const gate: { release?: (() => void) | undefined } = {};
/** Read through a call, so that the loop below is not narrowed away. */
const released = (): (() => void) | undefined => gate.release;

const mcp = createLilideckMcp({
  logger: { debug() {}, info() {}, warn() {}, error() {} },
  hooks: {
    async beforeTool(event) {
      const payload = { values: Array.from({ length: 20_000 }, (_, i) => i + 0.5) };
      registry.register(payload, undefined);
      event.context.signal.addEventListener("abort", () => {
        fired++;
        return payload.values.length;
      });
      requestId = event.context.requestId;
      await new Promise<void>((resolve) => (gate.release = resolve));
    },
  },
});
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
const server = mcp.createServer({ transport: "memory" });
const client = new Client({ name: "abort-listener", version: "1.0.0" });
await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

for (let i = 0; i < CALLS; i++) {
  gate.release = undefined;
  const pending = client.callTool({ name: "deck_list", arguments: {} }).catch(() => undefined);
  while (released() === undefined) await new Promise((resolve) => setImmediate(resolve));
  // No reason: the SDK aborts the request signal with the default `AbortError`.
  await client.notification({
    method: "notifications/cancelled",
    params: { requestId: requestId! },
  });
  await new Promise((resolve) => setTimeout(resolve, 2));
  released()?.();
  await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 20))]);
}
for (let round = 0; round < 10 && collected < CALLS; round++) {
  gc();
  await new Promise((resolve) => setTimeout(resolve, 30));
}
await client.close();
await server.close();
process.stdout.write(`${JSON.stringify({ calls: CALLS, fired, collected })}\n`);
