/**
 * Entry point `lilideck-mcp` (14-mcp.md, "Пакет и точки входа"): isomorphic, no Node
 * modules. `createLilideckMcp`, `createMemoryDeckStore`, `ToolError`, `ownerPolicy`, the
 * registries `TOOL_NAMES` and `MCP_ERROR_CODES`, the default limits `DEFAULT_MCP_LIMITS`, and
 * the types of options, callbacks and results.
 */
export { createLilideckMcp } from "./create_mcp.ts";
export { createMemoryDeckStore } from "./stores/memory_deck_store.ts";
export { ownerPolicy } from "./stores/owner_policy.ts";
export { MCP_ERROR_CODES, ToolError } from "./errors.ts";
export type {
  ArgumentDiagnostic,
  HostErrorCode,
  McpErrorCode,
  ToolDiagnostic,
  ToolFailure,
} from "./errors.ts";
export { TOOL_NAMES } from "./tools/names.ts";
export { DEFAULT_MCP_LIMITS } from "./limits.ts";
export type {
  AccessRequest,
  Action,
  AuthRequest,
  Authenticate,
  Authorize,
  Awaitable,
  CallContext,
  DeckChangeEvent,
  DeckId,
  DeckMeta,
  DeckRecord,
  DeckStore,
  DeckSummary,
  ErrorEvent,
  ExportEvent,
  Hooks,
  LilideckMcp,
  LilideckMcpOptions,
  Logger,
  McpLimits,
  Principal,
  RequestInfo,
  StoreContext,
  StoredAsset,
  ToolCallEvent,
  ToolName,
  ToolOutcome,
  ToolResultEvent,
  Workspace,
  WorkspaceFile,
} from "./types.ts";
