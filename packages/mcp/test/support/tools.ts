/**
 * Test-only tool definitions for the internal seam of the harness (`connect(…, { tools })`).
 *
 * `spyTool(name, body?)` is the registry definition of `name` — same schema, action,
 * `deckId` and `locks` — without `output` and `present`, whose handler records its calls
 * and runs `body` (default: `{ ran: true }`). Use it where a criterion needs a handler that
 * is still a stub, or one that fails on purpose.
 *
 * ```ts
 * const spy = spyTool("deck_apply", async (args, env) => { … });
 * const s = await connect(options, { tools: [spy.tool] });
 * expect(spy.calls).toHaveLength(0);
 * ```
 */
import type { ToolDefinition, ToolEnv } from "../../src/tools/contract.ts";
import type { ToolName } from "../../src/tools/names.ts";
import { TOOLS } from "../../src/tools/registry.ts";

export interface Spy {
  tool: ToolDefinition;
  calls: { args: Readonly<Record<string, unknown>>; env: ToolEnv }[];
}

export function spyTool(
  name: ToolName,
  body: (
    args: Readonly<Record<string, unknown>>,
    env: ToolEnv,
  ) => Promise<Record<string, unknown>> = async () => ({ ran: true }),
): Spy {
  const base = TOOLS.find((tool) => tool.name === name) as ToolDefinition;
  const { output: _output, present: _present, ...rest } = base;
  const calls: Spy["calls"] = [];
  return {
    calls,
    tool: {
      ...rest,
      async handler(args, env) {
        calls.push({ args, env });
        return body(args, env);
      },
    },
  };
}
