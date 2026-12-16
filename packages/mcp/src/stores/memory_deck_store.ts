/**
 * Deck store in memory (14-mcp.md, "Хранилище колод", "В памяти"). At most `maxDecks`
 * decks (default 1000); one more is `ToolError` `mcp/limit-exceeded`. The store hands
 * out and takes in copies, never references to what it holds. Ids are `d_` and 16
 * random base64url characters from Web Crypto. `list` returns decks in creation order.
 *
 * A cursor carries nothing about the decks: it is a random token the store remembers for
 * the subject (`principal.id`) it was issued to: at most `CURSORS_PER_PRINCIPAL` per
 * subject and `MAX_CURSORS` in all, the oldest forgotten first, so one subject cannot push
 * out another's cursors. A token stays valid for repeated use while the store keeps it; a
 * token it never issued, has forgotten or issued to another subject is `ToolError`
 * `mcp/invalid-arguments`.
 */
import type { AssetRef } from "lilydeck";
import { z } from "zod";
import { ToolError } from "../errors.ts";
import type { DeckRecord, DeckStore, DeckSummary, StoredAsset } from "../types.ts";

const OptionsSchema = z.strictObject({
  maxDecks: z.number().int().positive().optional(),
});

/** Live cursors one store remembers for one subject, and in all. */
const CURSORS_PER_PRINCIPAL = 100;
const MAX_CURSORS = 10_000;

interface Entry {
  /** Creation sequence number: the order of `list`. Never leaves the store. */
  seq: number;
  record: DeckRecord;
  assets: Map<string, StoredAsset>;
}

/** `count` random bytes as base64url without padding. */
function randomToken(count: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(count));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** `d_` and 16 base64url characters (96 random bits). */
export function newDeckId(): string {
  return `d_${randomToken(12)}`;
}

/** A clock that never repeats a value, so `updatedAt` always moves forward. */
function createClock(): () => string {
  let last = 0;
  return () => {
    last = Math.max(Date.now(), last + 1);
    return new Date(last).toISOString();
  };
}

function summary(entry: Entry): DeckSummary {
  const { id, revision, meta, deck } = entry.record;
  return { id, revision, meta: { ...meta }, slideCount: deck.slides.length };
}

const copyAsset = (asset: StoredAsset): StoredAsset => ({
  ref: structuredClone(asset.ref),
  bytes: asset.bytes.slice(),
});

/**
 * Throws `TypeError` for options that are neither `undefined` nor an object with only a
 * positive integer `maxDecks`.
 */
export function createMemoryDeckStore(options?: { maxDecks?: number }): DeckStore {
  if (
    options !== undefined &&
    (typeof options !== "object" || options === null || Array.isArray(options))
  ) {
    throw new TypeError("createMemoryDeckStore: options must be an object or undefined.");
  }
  const parsed = OptionsSchema.safeParse(options ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `options/${i.path.join("/")}: ${i.message}`);
    throw new TypeError(`createMemoryDeckStore: invalid options: ${problems.join("; ")}`);
  }
  const maxDecks = parsed.data.maxDecks ?? 1000;
  const decks = new Map<string, Entry>();
  const now = createClock();
  let seq = 0;
  /** Cursor token → its subject and the sequence number of the last deck of its page. */
  const cursors = new Map<string, { principal: string; after: number }>();
  /** Subject → its tokens, oldest first. */
  const byPrincipal = new Map<string, Set<string>>();
  const forget = (token: string): void => {
    const cursor = cursors.get(token);
    if (cursor === undefined) return;
    cursors.delete(token);
    const own = byPrincipal.get(cursor.principal);
    own?.delete(token);
    if (own?.size === 0) byPrincipal.delete(cursor.principal);
  };
  const issueCursor = (principal: string, after: number): string => {
    let token = randomToken(16);
    while (cursors.has(token)) token = randomToken(16);
    cursors.set(token, { principal, after });
    const own = byPrincipal.get(principal) ?? new Set<string>();
    byPrincipal.set(principal, own.add(token));
    if (own.size > CURSORS_PER_PRINCIPAL) forget(own.values().next().value as string);
    if (cursors.size > MAX_CURSORS) forget(cursors.keys().next().value as string);
    return token;
  };

  return {
    async create(input) {
      if (decks.size >= maxDecks) {
        throw new ToolError("mcp/limit-exceeded", `The store holds at most ${maxDecks} decks.`, {
          data: { limit: "maxDecks" },
        });
      }
      let id = newDeckId();
      while (decks.has(id)) id = newDeckId();
      const time = now();
      const record: DeckRecord = {
        id,
        revision: 1,
        deck: structuredClone(input.deck),
        meta: {
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.template === undefined ? {} : { template: input.template }),
          owner: input.owner,
          createdAt: time,
          updatedAt: time,
        },
      };
      const assets = new Map<string, StoredAsset>();
      for (const asset of input.assets) {
        if (!assets.has(asset.ref.id)) assets.set(asset.ref.id, copyAsset(asset));
      }
      decks.set(id, { seq: ++seq, record, assets });
      return structuredClone(record);
    },
    async head(id) {
      const entry = decks.get(id);
      return entry === undefined ? undefined : summary(entry);
    },
    async get(id) {
      const entry = decks.get(id);
      return entry === undefined ? undefined : structuredClone(entry.record);
    },
    async update(id, input) {
      const entry = decks.get(id);
      if (entry === undefined) return { ok: false, reason: "not-found" };
      if (entry.record.revision !== input.expectedRevision)
        return { ok: false, reason: "conflict" };
      entry.record = {
        ...entry.record,
        revision: entry.record.revision + 1,
        deck: structuredClone(input.deck),
        meta: { ...entry.record.meta, updatedAt: now() },
      };
      return { ok: true, record: structuredClone(entry.record) };
    },
    async delete(id) {
      return decks.delete(id);
    },
    async list(query, context) {
      let after = 0;
      if (query.cursor !== undefined) {
        const known = cursors.get(query.cursor);
        if (known === undefined || known.principal !== context.principal.id) {
          throw new ToolError("mcp/invalid-arguments", "The store did not issue this cursor.");
        }
        after = known.after;
      }
      const page: DeckSummary[] = [];
      let last: Entry | undefined;
      let more = false;
      for (const entry of decks.values()) {
        if (entry.seq <= after) continue;
        if (page.length === query.limit) {
          more = true;
          break;
        }
        page.push(summary(entry));
        last = entry;
      }
      return more && last !== undefined
        ? { decks: page, nextCursor: issueCursor(context.principal.id, last.seq) }
        : { decks: page };
    },
    async putAsset(id, asset) {
      const entry = decks.get(id);
      if (entry === undefined) return false;
      if (!entry.assets.has(asset.ref.id)) entry.assets.set(asset.ref.id, copyAsset(asset));
      return true;
    },
    async getAsset(id, assetId) {
      return decks.get(id)?.assets.get(assetId)?.bytes.slice();
    },
    async listAssets(id) {
      const entry = decks.get(id);
      if (entry === undefined) return [];
      return [...entry.assets.values()].map((a): AssetRef => structuredClone(a.ref));
    },
  };
}
