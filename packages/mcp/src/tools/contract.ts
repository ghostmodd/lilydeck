/**
 * The tool contract (14-mcp.md, "Контракт инструмента"). A tool is a file in `src/tools/`
 * and a line in `registry.ts`. Common code knows no tool by name; a handler never runs
 * outside the pipeline (`src/pipeline/run_call.ts`), which authenticates, checks the
 * arguments, authorizes, runs the hooks, takes the deck lock and shapes the result.
 *
 * A handler reports an expected failure by throwing `ToolError`; any other exception is
 * `mcp/internal`. Its value is checked against `output` before it is sent.
 */
import type { ContentBlock } from "@modelcontextprotocol/server";
import type { AssetGateOptions } from "lilideck";
import type { ImportLimits } from "lilideck/import";
import type { Template, TextMeasurer } from "lilideck/semantic";
import type { z } from "zod";
import type { CallStore } from "../stores/checked_store.ts";
import type {
  Action,
  Authenticate,
  Authorize,
  CallContext,
  DeckChangeEvent,
  DeckId,
  DeckStore,
  DeckSummary,
  ExportEvent,
  Hooks,
  LilideckMcpOptions,
  Logger,
  McpLimits,
  Workspace,
} from "../types.ts";
import type { ToolName } from "./names.ts";

/** Checked server options (`src/options.ts`): what handlers read. Frozen. */
export interface ToolSettings {
  readonly name: string;
  readonly version: string;
  /** The host store as given; handlers use `ToolEnv.store`, which checks its answers. */
  readonly store: DeckStore;
  readonly workspace: Workspace | undefined;
  /** Valid templates by name, in the order of the option. */
  readonly templates: ReadonlyMap<string, Template>;
  /** Name of a template in `templates`. */
  readonly defaultTemplate: string;
  readonly limits: McpLimits;
  readonly disabledTools: ReadonlySet<ToolName>;
  /** Passed to the core as is (`admitAsset`, `createMemoryAssetStore`, export `assetLimits`). */
  readonly assetGate: AssetGateOptions | undefined;
  readonly importLimits: Partial<ImportLimits> | undefined;
  readonly measurer: TextMeasurer | undefined;
  /** An exception or a wrong answer of it is the handler's `mcp/internal`. */
  readonly assetUrl: LilideckMcpOptions["assetUrl"];
  /**
   * The host's `auth` and `hooks` methods, each bound to the host's object: `this` inside is
   * that object, whoever calls them (`src/options.ts`).
   */
  readonly authenticate: Authenticate | undefined;
  /** `ownerPolicy()` when the host gave none. */
  readonly authorize: Authorize;
  readonly hooks: Hooks;
  /** A logger that never throws; by default `error` goes to `console.error`, the rest is silent. */
  readonly logger: Logger;
}

export interface ToolEnv {
  readonly context: CallContext;
  /** Summary of the deck from the "Цель" step; present for every tool with `deckId`. */
  readonly target?: DeckSummary;
  readonly settings: ToolSettings;
  /**
   * The host store bound to this call: answers are checked (`mcp/internal` on a broken
   * contract), every write first checks the request signal (`mcp/cancelled`), and a
   * successful write is remembered so that a later `mcp/internal` carries
   * `data.committed`, `data.deckId` and `data.revision`.
   */
  readonly store: CallStore;
  /**
   * Calls `onDeckChange` with `tool` and `context` filled in. An observer: it never
   * throws. Tools with `locks` call it inside the handler, hence under the deck lock;
   * `created` events (`deck_create`, `deck_import`) run outside any lock.
   */
  deckChanged(event: Omit<DeckChangeEvent, "tool" | "context">): Promise<void>;
  /** Calls `onExport` with `context` filled in. An observer: it never throws. */
  exported(event: Omit<ExportEvent, "context">): Promise<void>;
  /**
   * Adds content blocks after the JSON text block of a successful result (the `resource`
   * block of an inline export). Ignored when the call fails.
   */
  attach(blocks: readonly ContentBlock[]): void;
}

/** Tool annotations of the table in 14-mcp.md; `openWorldHint` is always `false`. */
export interface ToolAnnotations {
  readOnlyHint: boolean;
  /** Only for tools that are not read-only. */
  destructiveHint?: boolean;
  idempotentHint: boolean;
}

export interface ToolDefinition<
  I extends Record<string, unknown> = Record<string, unknown>,
  O extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly name: ToolName;
  readonly title: string;
  /** A function when the description depends on the server settings (layout list). */
  readonly description: string | ((settings: ToolSettings) => string);
  readonly action: Action;
  readonly annotations: ToolAnnotations;
  /** Strict schema of the arguments; the published JSON Schema is built from it. */
  readonly input: z.ZodType<I>;
  /**
   * Edits the published input schema when it describes more than the server checks (ops)
   * or offers what this server lacks (`file` without a workspace).
   */
  publish?(schema: Record<string, unknown>, settings: ToolSettings): Record<string, unknown>;
  /** Schema of a successful value. Only `slide_render` has none. */
  readonly output?: z.ZodType<O>;
  /** The deck the call is about. */
  deckId?(args: I): DeckId;
  /** True: the handler runs under the in-process lock of the deck from `deckId`. */
  readonly locks?: boolean;
  handler(args: I, env: ToolEnv): Promise<O>;
  /**
   * Content blocks instead of the serialized value, for a tool without `output`
   * (`slide_render`: one text block with the HTML). Tools with `output` always send the
   * JSON text block and add blocks with `ToolEnv.attach`.
   */
  present?(value: O): ContentBlock[];
}

/** Identity with inference: `export const deckOutline = defineTool({ … })`. */
export function defineTool<I extends Record<string, unknown>, O extends Record<string, unknown>>(
  definition: ToolDefinition<I, O>,
): ToolDefinition<I, O> {
  return definition;
}
