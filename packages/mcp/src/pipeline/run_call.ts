/**
 * The call pipeline (14-mcp.md, "Конвейер вызова"). Every `tools/call` to a known tool
 * goes through the same steps:
 *
 *  1. authentication;           7. after replaced arguments: steps 2–5 again, without
 *  2. arguments (strict);          the hook; a hook's arguments that fail the schema
 *  3. target: `DeckStore.head`;    are `mcp/internal`;
 *  4. authorization;            8. cancellation: `mcp/cancelled`, no handler;
 *  5. existence (after 4, so    9. handler, under the deck lock for `locks` tools;
 *     a forbidden deck and a    10. result: checked against `output`, shaped;
 *     missing one look alike);  11. `afterTool`, exactly once, whatever happened.
 *  6. `beforeTool` (with the summary `authorize` saw);
 *
 * Failures: `ToolError` goes to the agent with its code; any other exception is
 * `mcp/internal` with an `errorId` (and `data.committed` after a store write), its text
 * goes only to `logger.error` and `onError`. A `ToolError` is a host answer too: one with
 * the code `mcp/internal`, a `data` that does not survive a JSON round trip or
 * `diagnostics` that are not diagnostics is an unexpected failure. An error result is
 * shortened (diagnostics, then `data`, then the message) to fit `maxResultChars`.
 * Observers never affect the call; `afterTool` gets a deep-frozen copy of the outcome.
 * Callbacks get a derived abort signal, never the SDK's own.
 */
import type { AuthInfo, CallToolResult, ContentBlock } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  deckNotFound,
  isErrorCode,
  ToolError,
  type ToolDiagnostic,
  type ToolFailure,
} from "../errors.ts";
import type { Locks } from "../stores/locks.ts";
import { createCallStore } from "../stores/checked_store.ts";
import type { ToolDefinition, ToolEnv, ToolSettings } from "../tools/contract.ts";
import { capDiagnostics } from "../tools/support/diagnostics.ts";
import type {
  CallContext,
  DeckId,
  DeckSummary,
  Principal,
  RequestInfo,
  ToolOutcome,
} from "../types.ts";
import { deepFreeze, invalidArguments, parseArguments } from "./arguments.ts";
import { authenticate } from "./authenticate.ts";
import { CallbackContractError, checkBeforeTool, checkDecision } from "./callbacks.ts";
import { newErrorId, observe, reportError } from "./report.ts";

/** What the protocol layer hands to the pipeline for one `tools/call`. */
export interface CallRequest {
  /** `params.arguments` as received. */
  arguments: unknown;
  transport: string;
  requestId: string | number;
  signal: AbortSignal;
  http?: { authInfo?: AuthInfo; req?: { headers: Headers } } | undefined;
}

/** Shared state of one `LilydeckMcp` instance. */
export interface PipelineState {
  settings: ToolSettings;
  locks: Locks;
}

/** A successful value that does not match the tool's `output`: a server defect. */
class OutputContractError extends Error {
  constructor(tool: string, problem: string) {
    super(`${tool}: the result does not match the output schema: ${problem}`);
    this.name = "OutputContractError";
  }
}

interface Admitted {
  args: Readonly<Record<string, unknown>>;
  deckId: DeckId | undefined;
  target: DeckSummary | undefined;
}

const textLength = (content: readonly ContentBlock[]) =>
  content.reduce((sum, block) => sum + (block.type === "text" ? block.text.length : 0), 0);

/** Diagnostics of a `ToolError`, after a JSON round trip. */
const DiagnosticsSchema = z.array(
  z.strictObject({
    code: z.string().min(1),
    severity: z.enum(["error", "warning", "info"]),
    path: z.string().optional(),
    message: z.string(),
    data: z.record(z.string(), z.unknown()).optional(),
  }),
);

const jsonCopy = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The failure a `ToolError` is sent as, or `undefined` when it must be treated as an
 * unexpected failure: the code `mcp/internal`, a `data` that is not a JSON object, or
 * `diagnostics` that are not an array of diagnostics (14-mcp.md, "Ответы и сбои обратных
 * вызовов"). Never throws: a throwing getter or `toJSON` is a broken answer as well.
 */
function expectedFailure(error: ToolError, maxDiagnostics: number): ToolFailure | undefined {
  try {
    const { code, message } = error;
    if (code === "mcp/internal" || !isErrorCode(code) || typeof message !== "string") {
      return undefined;
    }
    const data = error.data === undefined ? undefined : jsonCopy(error.data);
    if (data !== undefined && !isRecord(data)) return undefined;
    let diagnostics: ToolDiagnostic[] | undefined;
    if (error.diagnostics !== undefined) {
      const parsed = DiagnosticsSchema.safeParse(jsonCopy(error.diagnostics));
      if (!parsed.success) return undefined;
      diagnostics = parsed.data as ToolDiagnostic[];
    }
    return {
      code,
      message,
      ...(data === undefined ? {} : { data }),
      ...(diagnostics === undefined ? {} : capDiagnostics(diagnostics, maxDiagnostics)),
    };
  } catch {
    return undefined;
  }
}

const errorText = (failure: ToolFailure) => JSON.stringify({ error: failure });

/**
 * The failure shortened to fit `maxResultChars` (14-mcp.md, "Общие правила"): first
 * diagnostics are dropped from the end (the capped list keeps errors first) and counted in
 * `diagnosticsOmitted`, then `data` is dropped, then the message is cut.
 */
function fitFailure(failure: ToolFailure, maxResultChars: number): ToolFailure {
  const fits = (candidate: ToolFailure) => errorText(candidate).length <= maxResultChars;
  if (fits(failure)) return failure;
  let fitted = failure;
  const all = failure.diagnostics;
  if (all !== undefined && all.length > 0) {
    const omitted = failure.diagnosticsOmitted ?? 0;
    const keep = (count: number): ToolFailure => ({
      ...failure,
      diagnostics: all.slice(0, count),
      diagnosticsOmitted: omitted + all.length - count,
    });
    let low = 0;
    let high = all.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits(keep(middle))) low = middle;
      else high = middle - 1;
    }
    fitted = keep(low);
    if (fits(fitted)) return fitted;
  }
  if (fitted.data !== undefined) {
    const { data: _data, ...rest } = fitted;
    fitted = rest;
    if (fits(fitted)) return fitted;
  }
  // Every character cut shortens the text by at least one; "…" marks the cut.
  let message = fitted.message;
  while (message.length > 0) {
    const over = errorText({ ...fitted, message: `${message}…` }).length - maxResultChars;
    if (over <= 0) break;
    message = message.slice(0, Math.max(0, message.length - over));
    if (/[\uD800-\uDBFF]$/.test(message)) message = message.slice(0, -1);
  }
  return { ...fitted, message: message.length > 0 ? `${message}…` : "" };
}

/**
 * A signal that aborts with `source` and with its reason, but is another object: host code
 * that tampers with it cannot affect the SDK. A plain controller with one `once` listener
 * on the source, not `AbortSignal.any`: Node keeps a composite signal aborted with the
 * default reason alive together with every listener on it, so a host's `abort` listener
 * would hold its memory forever.
 */
export function followSignal(source: AbortSignal): AbortSignal {
  const controller = new AbortController();
  if (source.aborted) controller.abort(source.reason);
  else source.addEventListener("abort", () => controller.abort(source.reason), { once: true });
  return controller.signal;
}

/** The protocol result of a failure; never throws. */
export function errorResult(failure: ToolFailure): CallToolResult {
  let text: string;
  try {
    text = errorText(failure);
  } catch {
    text = errorText({ code: "mcp/internal", message: "Internal error." });
  }
  return { isError: true, content: [{ type: "text", text }] };
}

export async function runCall(
  state: PipelineState,
  tool: ToolDefinition,
  request: CallRequest,
): Promise<CallToolResult> {
  const { settings, locks } = state;
  const started = performance.now();
  // Callbacks get a derived signal: it follows the request, but host code that tampers
  // with it cannot affect the delivery of the response (the SDK reads its own signal).
  const info: RequestInfo = Object.freeze({
    requestId: request.requestId,
    transport: request.transport,
    signal: followSignal(request.signal),
  });
  let principal: Principal | undefined;
  let args: Readonly<Record<string, unknown>> | undefined;
  let deckId: DeckId | undefined;
  let committed: { deckId: DeckId; revision: number } | undefined;
  let result: CallToolResult;
  let outcome: ToolOutcome;

  try {
    // 1. Authentication.
    principal = await authenticate(settings, request);
    const caller = principal;
    const context: CallContext = Object.freeze({ ...info, principal: caller });
    const store = createCallStore(
      settings.store,
      Object.freeze({ principal: caller, signal: info.signal }),
      {
        assetGate: settings.assetGate,
        onCommit: (id, revision) => (committed = { deckId: id, revision }),
      },
    );

    // 2–5. Arguments, target, authorization, existence.
    const admit = async (raw: unknown, fromHook: boolean): Promise<Admitted> => {
      const parsed = parseArguments(tool.input, raw);
      if (!parsed.ok) {
        if (fromHook) {
          throw new CallbackContractError("beforeTool", "returned arguments that fail the schema.");
        }
        throw invalidArguments(parsed.diagnostics);
      }
      args = parsed.args;
      const id = tool.deckId?.(parsed.args);
      deckId = id;
      // Step 3: an exception of `head` waits for the decision, so that a broken foreign
      // deck looks like a missing one.
      // The summary goes to `authorize`, `beforeTool` and the handler as one frozen copy.
      let target: DeckSummary | undefined;
      let headFailure: { error: unknown } | undefined;
      if (id !== undefined) {
        try {
          const summary = await store.head(id);
          target = summary === undefined ? undefined : deepFreeze(structuredClone(summary));
        } catch (error) {
          headFailure = { error };
        }
      }
      const decision = checkDecision(
        await settings.authorize({
          principal: caller,
          action: tool.action,
          tool: tool.name,
          args: parsed.args,
          ...(id === undefined ? {} : { deckId: id }),
          ...(target === undefined ? {} : { deck: target }),
          request: info,
        }),
      );
      if (!decision.allow) {
        throw new ToolError("mcp/forbidden", decision.reason ?? "The call is not allowed.");
      }
      if (headFailure !== undefined) throw headFailure.error;
      if (id !== undefined && target === undefined) {
        throw deckNotFound(id);
      }
      return { args: parsed.args, deckId: id, target };
    };
    let admitted = await admit(request.arguments, false);

    // 6–7. The hook; replaced arguments go through steps 2–5 again.
    const beforeTool = settings.hooks.beforeTool;
    if (beforeTool !== undefined) {
      const answer = checkBeforeTool(
        await beforeTool({
          tool: tool.name,
          action: tool.action,
          args: admitted.args,
          ...(admitted.deckId === undefined ? {} : { deckId: admitted.deckId }),
          ...(admitted.target === undefined ? {} : { deck: admitted.target }),
          context,
        }),
      );
      if (answer !== undefined && "deny" in answer) {
        throw new ToolError("mcp/hook-rejected", answer.deny || "The host rejected the call.");
      }
      if (answer !== undefined) admitted = await admit(answer.args, true);
    }

    // 8. Cancellation.
    if (request.signal.aborted) throw new ToolError("mcp/cancelled", "The request was cancelled.");

    // 9. Handler.
    const attached: ContentBlock[] = [];
    const observed = { tool: tool.name, principal: caller, request: info };
    const env: ToolEnv = {
      context,
      ...(admitted.target === undefined ? {} : { target: admitted.target }),
      settings,
      store,
      attach: (blocks) => {
        for (const block of blocks) attached.push(block);
      },
      deckChanged: (event) =>
        observe(settings, "onDeckChange", observed, () =>
          settings.hooks.onDeckChange?.(
            deepFreeze({ ...structuredClone(event), tool: tool.name, context }),
          ),
        ),
      exported: (event) =>
        observe(settings, "onExport", observed, () =>
          settings.hooks.onExport?.(Object.freeze({ ...event, context })),
        ),
    };
    const handlerArgs = admitted.args;
    const run = () => tool.handler(handlerArgs, env);
    const value =
      tool.locks === true && admitted.deckId !== undefined
        ? await locks.run(admitted.deckId, run)
        : await run();

    // 10. Result.
    ({ result, outcome } = shape(tool, value, attached, settings));
  } catch (error) {
    const failure = fitFailure(await toFailure(error), settings.limits.maxResultChars);
    result = errorResult(failure);
    outcome = { ok: false, error: failure };
  }

  // 11. afterTool: a deep-frozen copy, so that the hook cannot change the result.
  const afterTool = settings.hooks.afterTool;
  if (afterTool !== undefined) {
    const durationMs = performance.now() - started;
    const seen = outcome;
    await observe(
      settings,
      "afterTool",
      { tool: tool.name, ...(principal === undefined ? {} : { principal }), request: info },
      () =>
        afterTool(
          Object.freeze({
            tool: tool.name,
            action: tool.action,
            ...(args === undefined ? {} : { args }),
            ...(deckId === undefined ? {} : { deckId }),
            ...(principal === undefined ? {} : { principal }),
            request: info,
            outcome: deepFreeze(structuredClone(seen)),
            durationMs,
          }),
        ),
    );
  }
  return result;

  async function toFailure(error: unknown): Promise<ToolFailure> {
    if (error instanceof ToolError) {
      const failure = expectedFailure(error, settings.limits.maxDiagnostics);
      if (failure !== undefined) return failure;
    }
    const errorId = newErrorId();
    await reportError(settings, {
      errorId,
      error,
      tool: tool.name,
      ...(principal === undefined ? {} : { principal }),
      request: info,
    });
    return {
      code: "mcp/internal",
      message: `Internal error (errorId ${errorId}).`,
      errorId,
      ...(committed === undefined ? {} : { data: { committed: true, ...committed } }),
    };
  }
}

/**
 * Step 10: the value is checked against `output` and sent twice, as `structuredContent`
 * and as JSON in the first text block (blocks from `env.attach` follow it). A tool without
 * `output` sends the blocks of `present`. A read-only tool whose text does not fit in
 * `maxResultChars` fails with `mcp/limit-exceeded`; a tool that changed state shortens its
 * own lists (`support/truncate.ts`) and is never refused here.
 */
function shape(
  tool: ToolDefinition,
  value: Record<string, unknown>,
  attached: readonly ContentBlock[],
  settings: ToolSettings,
): { result: CallToolResult; outcome: ToolOutcome } {
  if (tool.output !== undefined) {
    const checked = tool.output.safeParse(value);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      throw new OutputContractError(
        tool.name,
        `${issue?.path.join("/") ?? ""} ${issue?.message ?? ""}`,
      );
    }
  }
  const text = JSON.stringify(value);
  const content: ContentBlock[] =
    tool.output === undefined && tool.present !== undefined
      ? tool.present(value)
      : [{ type: "text", text }, ...attached];
  if (tool.annotations.readOnlyHint && textLength(content) > settings.limits.maxResultChars) {
    throw new ToolError(
      "mcp/limit-exceeded",
      `The result is longer than ${settings.limits.maxResultChars} characters.`,
      { data: { limit: "maxResultChars" } },
    );
  }
  const copy = JSON.parse(text) as Record<string, unknown>;
  return {
    result: tool.output === undefined ? { content } : { content, structuredContent: copy },
    outcome: { ok: true, value: copy },
  };
}
