/**
 * Public types of `lilideck-mcp` (14-mcp.md): options, callbacks, events, state and the
 * store and workspace contracts. The listings of the spec are normative; field comments
 * repeat what a host must know.
 *
 * Callbacks are called as methods of the object the host passed them in (14-mcp.md, "Вызов
 * обратных вызовов"): inside `auth`, `hooks`, a store, a workspace or a logger, `this` is
 * that object, so `auth` and `hooks` may be class instances. No server object reaches a
 * callback through `this` or its arguments. The methods of `auth` and `hooks` are read once
 * at creation; assigning a method to the host object later has no effect.
 */
import type { AuthInfo, Server } from "@modelcontextprotocol/server";
import type { AssetGateOptions, AssetMeta, AssetRef, Deck } from "lilideck";
import type { ImportLimits } from "lilideck/import";
import type { Template, TextMeasurer } from "lilideck/semantic";
import type { ToolFailure } from "./errors.ts";
import type { ToolName } from "./tools/names.ts";

export type { ToolName } from "./tools/names.ts";

export type Awaitable<T> = T | Promise<T>;

// ---------------------------------------------------------------------------------------
// State

/** Pattern: `^[A-Za-z0-9_-]{1,64}$`. */
export type DeckId = string;

export interface DeckMeta {
  title?: string;
  /** Name of the template chosen at creation. */
  template?: string;
  /** `Principal.id` of the creator. */
  owner: string;
  /** ISO 8601 date and time with `Z`. The store sets the time. */
  createdAt: string;
  updatedAt: string;
}

export interface DeckRecord {
  id: DeckId;
  /** Integer from 1; grows by 1 with every change of the deck. */
  revision: number;
  deck: Deck;
  meta: DeckMeta;
}

export interface DeckSummary {
  id: DeckId;
  revision: number;
  meta: DeckMeta;
  slideCount: number;
}

export interface StoredAsset {
  ref: AssetRef;
  /** Bytes after the gate. */
  bytes: Uint8Array;
}

export interface StoreContext {
  principal: Principal;
  signal: AbortSignal;
}

/**
 * Deck store (14-mcp.md, "Хранилище колод"). It only stores: the server calls the asset
 * gate and checks every answer; a broken answer is `mcp/internal`.
 */
export interface DeckStore {
  /** Creates a deck with its assets: all or nothing. */
  create(
    input: {
      deck: Deck;
      title?: string;
      template?: string;
      owner: string;
      assets: readonly StoredAsset[];
    },
    context: StoreContext,
  ): Promise<DeckRecord>;
  /** Summary without reading the deck. */
  head(id: DeckId, context: StoreContext): Promise<DeckSummary | undefined>;
  get(id: DeckId, context: StoreContext): Promise<DeckRecord | undefined>;
  /** Compare-and-swap: writes only if the stored revision equals `expectedRevision`. */
  update(
    id: DeckId,
    input: { deck: Deck; expectedRevision: number },
    context: StoreContext,
  ): Promise<{ ok: true; record: DeckRecord } | { ok: false; reason: "not-found" | "conflict" }>;
  delete(id: DeckId, context: StoreContext): Promise<boolean>;
  list(
    query: { cursor?: string; limit: number },
    context: StoreContext,
  ): Promise<{ decks: DeckSummary[]; nextCursor?: string }>;
  /** Writing the same id again changes nothing. `false`: there is no such deck. */
  putAsset(id: DeckId, asset: StoredAsset, context: StoreContext): Promise<boolean>;
  getAsset(id: DeckId, assetId: string, context: StoreContext): Promise<Uint8Array | undefined>;
  listAssets(id: DeckId, context: StoreContext): Promise<AssetRef[]>;
}

/** Where the server reads and writes files (14-mcp.md, "Рабочая область"). */
export interface Workspace {
  /** Bytes for the reference in the `file` argument. Missing or not allowed: `undefined`. */
  read(
    ref: string,
    options: { maxBytes: number },
    context: CallContext,
  ): Promise<Uint8Array | undefined>;
  /** Saves a file; `undefined` if a file with this name exists and `overwrite` is not set. */
  write(
    file: WorkspaceFile,
    context: CallContext,
  ): Promise<{ uri: string; file?: string } | undefined>;
}

export interface WorkspaceFile {
  deckId: DeckId;
  /** Name with the extension; already checked by the server. */
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  overwrite: boolean;
}

// ---------------------------------------------------------------------------------------
// Calls and authorization

/** Callbacks receive a deep-frozen copy of what `authenticate` returned, `claims` included. */
export interface Principal {
  /** Stable id of the subject: a non-empty string of at most 200 characters. */
  id: string;
  scopes?: readonly string[];
  claims?: Readonly<Record<string, unknown>>;
}

export interface RequestInfo {
  readonly requestId: string | number;
  /** From `createServer({ transport })`; `"unknown"` if not given. */
  readonly transport: string;
  /**
   * Cancellation by the client or a dropped connection. A signal derived from the request's
   * own: it aborts with it but is another object. An `abort` listener added by host code
   * must not throw: the runtime reports such an exception as unhandled, and the server
   * cannot catch it.
   */
  readonly signal: AbortSignal;
}

export interface CallContext extends RequestInfo {
  readonly principal: Principal;
}

export interface AuthRequest {
  /** From `createServer({ transport })`. */
  transport: string;
  /** The token checked by the HTTP layer in OAuth mode. */
  authInfo?: AuthInfo;
  /** HTTP request headers, names in lower case. */
  headers?: Readonly<Record<string, string>>;
}

export type Authenticate = (request: AuthRequest) => Awaitable<Principal | null | undefined>;

export type Action =
  | "info:read"
  | "deck:create"
  | "deck:list"
  | "deck:read"
  | "deck:write"
  | "deck:delete"
  | "deck:export";

export interface AccessRequest {
  principal: Principal;
  action: Action;
  tool: ToolName;
  /** Checked arguments of the call: a frozen copy. */
  args: Readonly<Record<string, unknown>>;
  deckId?: DeckId;
  /** Summary of the deck; `undefined` if there is no deck or the action is not about a deck. */
  deck?: DeckSummary;
  request: RequestInfo;
}

export type Authorize = (
  request: AccessRequest,
) => Awaitable<boolean | { allow: boolean; reason?: string }>;

// ---------------------------------------------------------------------------------------
// Hooks

export type ToolOutcome =
  { ok: true; value: Record<string, unknown> } | { ok: false; error: ToolFailure };

export interface ToolCallEvent {
  tool: ToolName;
  action: Action;
  /** Checked arguments: a frozen copy. They change only by returning `args`. */
  args: Readonly<Record<string, unknown>>;
  deckId?: DeckId;
  /** Summary of the deck, the same that `authorize` received. */
  deck?: DeckSummary;
  context: CallContext;
}

export interface ToolResultEvent {
  tool: ToolName;
  action: Action;
  /** Absent if the arguments did not pass the check or the call was rejected earlier. */
  args?: Readonly<Record<string, unknown>>;
  deckId?: DeckId;
  /** Absent if the caller is not authenticated. */
  principal?: Principal;
  request: RequestInfo;
  outcome: ToolOutcome;
  durationMs: number;
}

export interface DeckChangeEvent {
  type: "created" | "updated" | "deleted";
  deckId: DeckId;
  /** Revision after the change; the last one for a deleted deck. */
  revision: number;
  tool: ToolName;
  /** The deck before and after; `created` has only `after`, `deleted` only `before`. Read only. */
  before?: Deck;
  after?: Deck;
  context: CallContext;
}

export interface ExportEvent {
  deckId: DeckId;
  revision: number;
  format: "pptx" | "lilideck";
  name: string;
  bytes: number;
  delivery: "workspace" | "inline";
  uri: string;
  context: CallContext;
}

export interface ErrorEvent {
  errorId: string;
  error: unknown;
  tool?: ToolName;
  principal?: Principal;
  request?: RequestInfo;
}

/**
 * Hooks, called as methods of this object (`this` is the object the host passed). Only
 * `beforeTool` affects a call; the others are observers whose exceptions are logged.
 */
export interface Hooks {
  /**
   * Returned `args` REPLACE the arguments, they are not merged: steps 2–5 run again for
   * them. A string in `deny`, the empty one included, rejects the call and wins over `args`.
   */
  beforeTool?(
    event: ToolCallEvent,
  ): Awaitable<void | { args?: Record<string, unknown>; deny?: string }>;
  afterTool?(event: ToolResultEvent): Awaitable<void>;
  onDeckChange?(event: DeckChangeEvent): Awaitable<void>;
  onExport?(event: ExportEvent): Awaitable<void>;
  onError?(event: ErrorEvent): Awaitable<void>;
}

// ---------------------------------------------------------------------------------------
// Server

export interface McpLimits {
  /** Decoded `base64` argument; a file returned inline by `deck_export`. Default 8 MiB. */
  maxInlineBytes: number;
  /** A file read from the workspace. Default 50 MiB. */
  maxFileBytes: number;
  /** Length of the text block of a result. Default 40 000. */
  maxResultChars: number;
  /** Diagnostics in one result. Default 100. */
  maxDiagnostics: number;
  /** The asset catalogue of a deck at `asset_add`. Default 500. */
  maxAssetsPerDeck: number;
}

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

export interface LilideckMcpOptions {
  /** Server name and version for the client. Default `"lilideck"` and the package version. */
  name?: string;
  version?: string;
  /** Default: a store in memory. */
  store?: DeckStore;
  /** Default: no workspace. */
  workspace?: Workspace;
  /** Default `[defaultTemplate]` of the core. Names are unique. */
  templates?: readonly Template[];
  /** Template of decks without one. Default: the first of `templates`. */
  defaultTemplate?: string;
  /** Methods read once at creation; assigning a method to the object later has no effect. */
  auth?: { authenticate?: Authenticate; authorize?: Authorize };
  /** Methods read once at creation; assigning a method to the object later has no effect. */
  hooks?: Hooks;
  limits?: Partial<McpLimits>;
  /** Tools the server neither lists nor runs. */
  disabledTools?: readonly ToolName[];
  /** Passed to the core as is. */
  assetGate?: AssetGateOptions;
  importLimits?: Partial<ImportLimits>;
  measurer?: TextMeasurer;
  /**
   * Picture address in the HTML of `slide_render`. Without it pictures are placeholders.
   * May be async: it is asked once per picture of the rendered slide.
   */
  assetUrl?: (
    asset: { deckId: DeckId; id: string; meta: AssetMeta },
    context: CallContext,
  ) => Awaitable<string | undefined>;
  logger?: Logger;
}

/** A frozen instance; the HTTP layer knows its settings by the object itself. */
export interface LilideckMcp {
  /** A new protocol server bound to this instance. It connects to exactly one transport. */
  createServer(connection?: { transport?: string }): Server;
}
