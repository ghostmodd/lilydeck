/**
 * `createLilydeckMcp` (14-mcp.md, "Создание сервера"; decision M8). One instance holds the
 * shared state — checked settings, stores, locks — and makes any number of protocol
 * servers: one per stdio connection, one per HTTP request. Each server is the SDK's
 * low-level `Server` with its own `tools/list` and `tools/call`: the SDK validates nothing,
 * the pipeline does everything (`src/pipeline/`).
 */
import {
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type ServerContext,
  type Tool,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { ToolError } from "./errors.ts";
import { serverInstructions } from "./instructions.ts";
import { parseMcpOptions } from "./options.ts";
import { authenticate } from "./pipeline/authenticate.ts";
import { newErrorId, reportError } from "./pipeline/report.ts";
import { followSignal, runCall, type PipelineState } from "./pipeline/run_call.ts";
import { createLocks } from "./stores/locks.ts";
import type { ToolDefinition, ToolSettings } from "./tools/contract.ts";
import { TOOLS } from "./tools/registry.ts";
import { publishedSchema, withoutDisabled } from "./tools/support/publish.ts";
import type { LilydeckMcp, LilydeckMcpOptions } from "./types.ts";

/** A tool as `tools/list` publishes it, with the JSON Schema its results are projected by. */
interface PublishedTool {
  definition: ToolDefinition;
  listed: Tool;
  outputSchema: Record<string, unknown> | undefined;
}

const toJsonSchema = (schema: z.ZodType, io: "input" | "output") =>
  z.toJSONSchema(schema, { target: "draft-2020-12", io }) as Record<string, unknown>;

/** Published schemas are portable and name no disabled tool (`tools/support/publish.ts`). */
function publishTool(definition: ToolDefinition, settings: ToolSettings): PublishedTool {
  const { disabledTools } = settings;
  const portable = (schema: Record<string, unknown>) =>
    publishedSchema(schema, disabledTools) as Record<string, unknown>;
  const input = toJsonSchema(definition.input, "input");
  const inputSchema = portable(
    definition.publish === undefined ? input : definition.publish(input, settings),
  );
  const outputSchema =
    definition.output === undefined
      ? undefined
      : portable(toJsonSchema(definition.output, "output"));
  const description = withoutDisabled(
    typeof definition.description === "string"
      ? definition.description
      : definition.description(settings),
    disabledTools,
  );
  const { readOnlyHint, destructiveHint, idempotentHint } = definition.annotations;
  const listed = {
    name: definition.name,
    title: definition.title,
    description,
    inputSchema,
    ...(outputSchema === undefined ? {} : { outputSchema }),
    annotations: {
      readOnlyHint,
      ...(destructiveHint === undefined ? {} : { destructiveHint }),
      idempotentHint,
      openWorldHint: false,
    },
  } as Tool;
  return { definition, listed, outputSchema };
}

const ConnectionSchema = z.strictObject({ transport: z.string().min(1).optional() });

/** Checked settings of every instance made here; not part of the public type. */
const instanceSettings = new WeakMap<LilydeckMcp, ToolSettings>();

/**
 * Internal: the checked settings of an instance made by `createLilydeckMcp`, `undefined`
 * for any other object. The HTTP layer learns from them whether `authenticate` is set and
 * reports its own failures through them.
 */
export const settingsOf = (mcp: LilydeckMcp): ToolSettings | undefined => instanceSettings.get(mcp);

/**
 * Builds an instance over the given tool definitions. Internal seam: tests replace a
 * definition by name; `createLilydeckMcp` passes the registry.
 */
export function createMcpWithTools(
  options: unknown,
  tools: readonly ToolDefinition[],
): LilydeckMcp {
  const settings = parseMcpOptions(options);
  const state: PipelineState = { settings, locks: createLocks() };
  const enabled = new Map<string, PublishedTool>();
  for (const tool of tools) {
    if (!settings.disabledTools.has(tool.name)) enabled.set(tool.name, publishTool(tool, settings));
  }
  const listed = [...enabled.values()].map((tool) => tool.listed);
  const instructions = serverInstructions(settings);

  /** `tools/list` passes only step 1; a refusal is a protocol error carrying the code. */
  async function authenticateList(transport: string, ctx: ServerContext): Promise<void> {
    try {
      await authenticate(settings, { transport, http: ctx.http });
    } catch (error) {
      if (error instanceof ToolError && error.code !== "mcp/internal") {
        throw new ProtocolError(ProtocolErrorCode.InvalidRequest, error.message, {
          code: error.code,
        });
      }
      const errorId = newErrorId();
      await reportError(settings, {
        errorId,
        error,
        request: {
          requestId: ctx.mcpReq.id,
          transport,
          signal: followSignal(ctx.mcpReq.signal),
        },
      });
      throw new ProtocolError(
        ProtocolErrorCode.InternalError,
        `Internal error (errorId ${errorId}).`,
        {
          code: "mcp/internal",
          errorId,
        },
      );
    }
  }

  // Frozen: the HTTP layer reads the settings through `settingsOf`, never from fields.
  const mcp: LilydeckMcp = Object.freeze({
    createServer(connection?: { transport?: string }) {
      const parsed = ConnectionSchema.safeParse(connection === undefined ? {} : connection);
      if (!parsed.success) {
        throw new TypeError("createServer: connection must be { transport?: non-empty string }.");
      }
      const transport = parsed.data.transport ?? "unknown";
      const server = new Server(
        { name: settings.name, version: settings.version },
        { capabilities: { tools: { listChanged: false } }, instructions },
      );
      server.setRequestHandler("tools/list", async (_request, ctx) => {
        await authenticateList(transport, ctx);
        return { tools: listed };
      });
      server.setRequestHandler("tools/call", async (request, ctx) => {
        const tool = enabled.get(request.params.name);
        if (tool === undefined) {
          throw new ProtocolError(
            ProtocolErrorCode.InvalidParams,
            `Unknown tool: ${request.params.name}`,
          );
        }
        const result = await runCall(state, tool.definition, {
          arguments: request.params.arguments,
          transport,
          requestId: ctx.mcpReq.id,
          signal: ctx.mcpReq.signal,
          http: ctx.http,
        });
        return server.projectCallToolResult(result, tool.outputSchema);
      });
      return server;
    },
  });
  instanceSettings.set(mcp, settings);
  return mcp;
}

/** Throws `TypeError` for invalid options (see `src/options.ts`). */
export function createLilydeckMcp(options?: LilydeckMcpOptions): LilydeckMcp {
  return createMcpWithTools(options, TOOLS);
}
