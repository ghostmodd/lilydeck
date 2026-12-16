/**
 * The host store as a handler sees it (14-mcp.md, "Хранилище колод"):
 *
 * - every answer is checked: the id is the requested one and fits the pattern, the
 *   revision is a positive integer (exactly one more than expected after `update`), the
 *   owner is a non-empty string, dates are ISO 8601 date-times with `Z`, asset references
 *   pass the core's metadata schema. A violation throws `StoreContractError`, which the
 *   pipeline reports as `mcp/internal`, never as an agent's error;
 * - every write first checks the request signal (`mcp/cancelled`); a started write runs
 *   to its end;
 * - a successful write is reported to `onCommit`, so that a later `mcp/internal` carries
 *   `data.committed`.
 *
 * `assetStore(id)` is the core's `AssetStore` over the asset catalogue of one deck: `put`
 * is the gate (`admitAsset` with the server's `assetGate`) and then `putAsset` with the
 * cleaned bytes, so a host store never receives bytes that did not pass the gate.
 */
import {
  AssetIdSchema,
  AssetMetaSchema,
  admitAsset,
  type AssetGateOptions,
  type AssetRef,
  type AssetStore,
  type Deck,
} from "lilydeck";
import { z } from "zod";
import { deckNotFound, ToolError } from "../errors.ts";
import type {
  DeckId,
  DeckRecord,
  DeckStore,
  DeckSummary,
  StoreContext,
  StoredAsset,
} from "../types.ts";

/** A broken store contract: `mcp/internal` (the message goes to the logs only). */
export class StoreContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreContractError";
  }
}

export const DECK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const DeckIdSchema = z.string().regex(DECK_ID_PATTERN);

/** ISO 8601 date and time in UTC with `Z`, e.g. `2026-12-04T10:00:00.000Z`. */
export const StoreDateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/)
  .refine((value) => !Number.isNaN(Date.parse(value)));

const RevisionSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const MetaSchema = z.strictObject({
  title: z.string().exactOptional(),
  template: z.string().exactOptional(),
  owner: z.string().min(1),
  createdAt: StoreDateTimeSchema,
  updatedAt: StoreDateTimeSchema,
});

/** The deck itself is the server's own output (`create`/`update` input); only its shape is checked. */
const DeckShapeSchema = z.custom<Deck>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { slides?: unknown }).slides) &&
    typeof (value as { assets?: unknown }).assets === "object",
);

const RecordSchema = z.strictObject({
  id: DeckIdSchema,
  revision: RevisionSchema,
  deck: DeckShapeSchema,
  meta: MetaSchema,
});

const SummarySchema = z.strictObject({
  id: DeckIdSchema,
  revision: RevisionSchema,
  meta: MetaSchema,
  slideCount: z.number().int().nonnegative(),
});

const AssetRefSchema = z.strictObject({ id: AssetIdSchema, meta: AssetMetaSchema });

const UpdateAnswerSchema = z.union([
  z.strictObject({ ok: z.literal(true), record: RecordSchema }),
  z.strictObject({ ok: z.literal(false), reason: z.enum(["not-found", "conflict"]) }),
]);

const ListAnswerSchema = z.strictObject({
  decks: z.array(SummarySchema),
  nextCursor: z.string().exactOptional(),
});

const BytesSchema = z.instanceof(Uint8Array);

/** `DeckStore` without the context argument, bound to one call. */
export interface CallStore {
  create(input: {
    deck: Deck;
    title?: string;
    template?: string;
    owner: string;
    assets: readonly StoredAsset[];
  }): Promise<DeckRecord>;
  head(id: DeckId): Promise<DeckSummary | undefined>;
  get(id: DeckId): Promise<DeckRecord | undefined>;
  update(
    id: DeckId,
    input: { deck: Deck; expectedRevision: number },
  ): Promise<{ ok: true; record: DeckRecord } | { ok: false; reason: "not-found" | "conflict" }>;
  delete(id: DeckId): Promise<boolean>;
  list(query: {
    cursor?: string;
    limit: number;
  }): Promise<{ decks: DeckSummary[]; nextCursor?: string }>;
  putAsset(id: DeckId, asset: StoredAsset): Promise<boolean>;
  getAsset(id: DeckId, assetId: string): Promise<Uint8Array | undefined>;
  listAssets(id: DeckId): Promise<AssetRef[]>;
  /** The core's `AssetStore` over the catalogue of deck `id` (gate, then `putAsset`). */
  assetStore(id: DeckId): AssetStore;
}

function check<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const at = issue === undefined ? "" : `/${issue.path.map(String).join("/")}`;
    throw new StoreContractError(`${what}: invalid answer at '${at}': ${issue?.message ?? ""}`);
  }
  return parsed.data;
}

function sameId(answer: { id: string }, id: DeckId, what: string): void {
  if (answer.id !== id) throw new StoreContractError(`${what}: answered for another deck id.`);
}

export function createCallStore(
  store: DeckStore,
  context: StoreContext,
  options: {
    assetGate: AssetGateOptions | undefined;
    /** A write reached the store: the deck and its revision after the write. */
    onCommit: (deckId: DeckId, revision: number) => void;
  },
): CallStore {
  /** Last revision seen for a deck in this call: the revision of a deleted deck. */
  const known = new Map<DeckId, number>();
  const beforeWrite = () => {
    if (context.signal.aborted) throw new ToolError("mcp/cancelled", "The request was cancelled.");
  };

  const call: CallStore = {
    async create(input) {
      beforeWrite();
      const record = check(RecordSchema, await store.create(input, context), "DeckStore.create");
      if (record.revision !== 1) {
        throw new StoreContractError("DeckStore.create: a new deck must have revision 1.");
      }
      known.set(record.id, record.revision);
      options.onCommit(record.id, record.revision);
      return record;
    },
    async head(id) {
      const answer = await store.head(id, context);
      if (answer === undefined) return undefined;
      const summary = check(SummarySchema, answer, "DeckStore.head");
      sameId(summary, id, "DeckStore.head");
      known.set(id, summary.revision);
      return summary;
    },
    async get(id) {
      const answer = await store.get(id, context);
      if (answer === undefined) return undefined;
      const record = check(RecordSchema, answer, "DeckStore.get");
      sameId(record, id, "DeckStore.get");
      known.set(id, record.revision);
      return record;
    },
    async update(id, input) {
      beforeWrite();
      const answer = check(
        UpdateAnswerSchema,
        await store.update(id, input, context),
        "DeckStore.update",
      );
      if (!answer.ok) return answer;
      sameId(answer.record, id, "DeckStore.update");
      if (answer.record.revision !== input.expectedRevision + 1) {
        throw new StoreContractError("DeckStore.update: the revision must grow by exactly 1.");
      }
      known.set(id, answer.record.revision);
      options.onCommit(id, answer.record.revision);
      return answer;
    },
    async delete(id) {
      beforeWrite();
      const deleted = check(z.boolean(), await store.delete(id, context), "DeckStore.delete");
      const revision = known.get(id);
      if (deleted && revision !== undefined) options.onCommit(id, revision);
      return deleted;
    },
    async list(query) {
      const answer = check(ListAnswerSchema, await store.list(query, context), "DeckStore.list");
      if (answer.decks.length > query.limit) {
        throw new StoreContractError("DeckStore.list: more decks than the limit.");
      }
      return answer;
    },
    async putAsset(id, asset) {
      beforeWrite();
      const stored = check(
        z.boolean(),
        await store.putAsset(id, asset, context),
        "DeckStore.putAsset",
      );
      const revision = known.get(id);
      if (stored && revision !== undefined) options.onCommit(id, revision);
      return stored;
    },
    async getAsset(id, assetId) {
      const bytes = await store.getAsset(id, assetId, context);
      return bytes === undefined ? undefined : check(BytesSchema, bytes, "DeckStore.getAsset");
    },
    async listAssets(id) {
      return check(
        z.array(AssetRefSchema),
        await store.listAssets(id, context),
        "DeckStore.listAssets",
      );
    },
    assetStore(id) {
      return {
        async put(bytes) {
          const admitted = await admitAsset(bytes, options.assetGate);
          if (!admitted.ok) return admitted;
          const { ref, bytes: cleaned } = admitted.value;
          if (!(await call.putAsset(id, { ref, bytes: cleaned }))) {
            throw deckNotFound(id);
          }
          return { ok: true, value: ref, diagnostics: admitted.diagnostics };
        },
        get: (assetId) => call.getAsset(id, assetId),
        has: async (assetId) => (await call.getAsset(id, assetId)) !== undefined,
      };
    },
  };
  return call;
}
