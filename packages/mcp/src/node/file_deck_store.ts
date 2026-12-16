/**
 * Deck store on disk (14-mcp.md, "Хранилище колод", "На диске").
 *
 * Layout, one directory per deck named by its id:
 *
 *   <directory>/<id>/record.json        summary: id, revision, meta, slideCount (the commit point)
 *   <directory>/<id>/deck.<rev>.json    the deck at revision <rev>
 *   <directory>/<id>/assets/<aid>.bin   asset bytes
 *   <directory>/<id>/assets/<aid>.json  asset reference (written after the bytes)
 *
 * - `head` reads only `record.json`; the deck is never read for a summary.
 * - Every write is a temporary file and a rename. `update` writes the new `deck.<rev+1>.json`
 *   first and then renames `record.json`: that rename is the commit, so a crash leaves either
 *   the old or the new revision, never a mix. Leftovers of a crash are ignored and removed
 *   by the next `update`.
 * - `create` builds the whole deck directory (record, deck, assets) under a temporary name
 *   and renames it into place: all or nothing. `delete` renames the directory away first;
 *   after that rename the deck is gone, and a failure to remove the renamed directory is not
 *   an error: leftovers (`.trash-*`, unfinished `.tmp-*`) are swept at the next `create` or
 *   `delete`.
 * - Only ids of the store's own shape (`d_` and 16 base64url characters) are known. The id is
 *   checked before any path is built; any other id does not exist.
 * - Operations on one deck run one at a time inside the process (compare-and-swap is reliable
 *   within one process; several processes on one directory are not supported).
 * - A corrupted record file is a store failure, not a missing deck: the operation throws a
 *   plain `Error` (the server reports `mcp/internal` with an `errorId`, the text stays in the
 *   logs), so that a broken deck is never mistaken for a deleted one. `list` skips decks whose
 *   record cannot be read, so that one broken deck does not make the whole list unusable.
 * - Answers are fresh objects parsed from disk, never references to internal state.
 * - A `list` cursor is a random token that the store instance maps to the sort key of the
 *   last deck of the page; it says nothing about the decks. It belongs to the principal it
 *   was issued to: the last `MAX_CURSORS_PER_PRINCIPAL` tokens of each principal, and
 *   `MAX_CURSORS` in all, stay valid for repeated use by that principal; any other cursor,
 *   another principal's included, is `mcp/invalid-arguments`.
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  type FileHandle,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { AssetIdSchema, type AssetRef } from "lilydeck";
import { z } from "zod";
import { ToolError } from "../errors.ts";
import { StoreDateTimeSchema } from "../stores/checked_store.ts";
import { createLocks } from "../stores/locks.ts";
import { newDeckId } from "../stores/memory_deck_store.ts";
import type { DeckRecord, DeckStore, DeckSummary, StoredAsset } from "../types.ts";
import { isCode } from "./errno.ts";

/** The only ids this store knows: `d_` and 16 base64url characters. */
const OWN_ID = /^d_[A-Za-z0-9_-]{16}$/;

const SummaryFileSchema = z.strictObject({
  id: z.string().regex(OWN_ID),
  revision: z.number().int().positive(),
  meta: z.strictObject({
    title: z.string().exactOptional(),
    template: z.string().exactOptional(),
    owner: z.string().min(1),
    createdAt: StoreDateTimeSchema,
    updatedAt: StoreDateTimeSchema,
  }),
  slideCount: z.number().int().nonnegative(),
});

const DeckFileSchema = z.custom<DeckRecord["deck"]>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { slides?: unknown }).slides),
);

/** The asset reference file: the reference and the moment it was added (for a stable order). */
const AssetFileSchema = z.strictObject({
  ref: z.custom<AssetRef>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      AssetIdSchema.safeParse((value as { id?: unknown }).id).success,
  ),
  at: z.number().finite(),
});

/** Names of the store's own leftovers at the root: the shape `randomUUID` gives. */
const LEFTOVER = /^\.(tmp|trash)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A leftover younger than this may still be in use by another store instance. */
const LEFTOVER_AGE_MS = 10 * 60 * 1000;

/** Cursors remembered per principal and in all; the oldest is forgotten first. */
const MAX_CURSORS_PER_PRINCIPAL = 100;
const MAX_CURSORS = 10_000;

type Summary = z.infer<typeof SummaryFileSchema>;

/** Reads and parses a JSON file; `undefined` if the file does not exist. */
async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isCode(error, "ENOENT", "ENOTDIR")) return undefined;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Corrupted file in the deck store: ${path}`);
  }
}

/** Writes a file through a temporary name in the same directory and a rename. */
async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  const temporary = `${path}.tmp-${randomUUID()}`;
  let handle: FileHandle | undefined;
  try {
    handle = await open(temporary, "wx");
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, path);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    (error: unknown) => {
      if (isCode(error, "ENOENT", "ENOTDIR")) return false;
      throw error;
    },
  );

export function createFileDeckStore(directory: string): DeckStore {
  if (typeof directory !== "string" || directory === "" || directory.includes("\0")) {
    throw new TypeError("createFileDeckStore: directory must be a non-empty path string.");
  }
  const root = resolve(directory);
  const locks = createLocks();
  /**
   * Cursor token → the principal it was issued to and the sort key `<createdAt>|<id>` of the
   * last deck of its page; oldest first. `issued` holds each principal's tokens, oldest first.
   */
  const cursors = new Map<string, { principal: string; after: string }>();
  const issued = new Map<string, Set<string>>();
  const forgetCursor = (token: string): void => {
    const entry = cursors.get(token);
    if (entry === undefined) return;
    cursors.delete(token);
    const own = issued.get(entry.principal);
    own?.delete(token);
    if (own?.size === 0) issued.delete(entry.principal);
  };
  /** A fresh token for `principal`; its oldest beyond its share, then the oldest overall, go. */
  const issueCursor = (principal: string, after: string): string => {
    let token = randomBytes(16).toString("base64url");
    while (cursors.has(token)) token = randomBytes(16).toString("base64url");
    cursors.set(token, { principal, after });
    const own = issued.get(principal) ?? new Set<string>();
    issued.set(principal, own);
    own.add(token);
    if (own.size > MAX_CURSORS_PER_PRINCIPAL) forgetCursor(own.values().next().value as string);
    if (cursors.size > MAX_CURSORS) forgetCursor(cursors.keys().next().value as string);
    return token;
  };

  /** A clock that never repeats a value, so dates and asset order always move forward. */
  let lastTick = 0;
  const tick = (atLeast = 0): number => {
    lastTick = Math.max(Date.now(), lastTick + 1, atLeast);
    return lastTick;
  };

  /** Directories that `create` is building right now: not leftovers. */
  const inProgress = new Set<string>();

  /**
   * Removes, best effort, what a failed cleanup or a crash left at the root: `.trash-<uuid>`
   * directories of deleted decks and `.tmp-<uuid>` directories of creations that did not
   * finish. Only directories of exactly that shape and older than `LEFTOVER_AGE_MS` are
   * removed: anything else in the directory is not the store's, and a fresh one may belong to
   * another instance that is still building it. Runs at the start of every `create` and
   * `delete`.
   */
  async function sweep(): Promise<void> {
    const names = await readdir(root).catch(() => [] as string[]);
    for (const name of names) {
      const path = join(root, name);
      if (!LEFTOVER.test(name) || inProgress.has(path)) continue;
      const info = await lstat(path).catch(() => undefined);
      if (info === undefined || !info.isDirectory()) continue;
      if (Date.now() - info.mtimeMs <= LEFTOVER_AGE_MS) continue;
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  const deckDir = (id: string) => join(root, id);
  const recordPath = (id: string) => join(deckDir(id), "record.json");
  const deckPath = (id: string, revision: number) => join(deckDir(id), `deck.${revision}.json`);
  const assetsDir = (id: string) => join(deckDir(id), "assets");

  async function readSummary(id: string): Promise<Summary | undefined> {
    const raw = await readJson(recordPath(id));
    if (raw === undefined) return undefined;
    const parsed = SummaryFileSchema.safeParse(raw);
    if (!parsed.success || parsed.data.id !== id) {
      throw new Error(`Corrupted record in the deck store: ${recordPath(id)}`);
    }
    return parsed.data;
  }

  async function readDeck(id: string, revision: number): Promise<DeckRecord["deck"]> {
    const raw = await readJson(deckPath(id, revision));
    const parsed = DeckFileSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`Missing or corrupted deck in the store: ${id}`);
    return parsed.data;
  }

  const toSummary = (file: Summary): DeckSummary => ({
    id: file.id,
    revision: file.revision,
    meta: file.meta,
    slideCount: file.slideCount,
  });

  function assetPaths(id: string, assetId: string) {
    const base = join(assetsDir(id), assetId);
    return { bytes: `${base}.bin`, ref: `${base}.json` };
  }

  /** Writes the files of an asset: bytes first, then the reference that makes it visible. */
  async function writeAsset(into: string, asset: StoredAsset, at: number) {
    const base = join(into, asset.ref.id);
    await writeAtomic(`${base}.bin`, asset.bytes);
    await writeAtomic(`${base}.json`, JSON.stringify({ ref: asset.ref, at }));
  }

  function checkAsset(asset: StoredAsset): void {
    if (!AssetIdSchema.safeParse(asset.ref.id).success) {
      throw new TypeError("DeckStore: the asset id is not a valid asset id.");
    }
  }

  return {
    async create(input) {
      for (const asset of input.assets) checkAsset(asset);
      await sweep();
      let id = newDeckId();
      while (await exists(deckDir(id))) id = newDeckId();
      return locks.run(id, async () => {
        const time = new Date(tick()).toISOString();
        const summary: Summary = {
          id,
          revision: 1,
          meta: {
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.template === undefined ? {} : { template: input.template }),
            owner: input.owner,
            createdAt: time,
            updatedAt: time,
          },
          slideCount: input.deck.slides.length,
        };
        const deckJson = JSON.stringify(input.deck);
        await mkdir(root, { recursive: true });
        const building = join(root, `.tmp-${randomUUID()}`);
        inProgress.add(building);
        try {
          await mkdir(join(building, "assets"), { recursive: true });
          await writeAtomic(join(building, "deck.1.json"), deckJson);
          const seen = new Set<string>();
          for (const asset of input.assets) {
            if (seen.has(asset.ref.id)) continue;
            seen.add(asset.ref.id);
            await writeAsset(join(building, "assets"), asset, tick());
          }
          await writeAtomic(join(building, "record.json"), JSON.stringify(summary));
          await rename(building, deckDir(id));
        } catch (error) {
          await rm(building, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        } finally {
          inProgress.delete(building);
        }
        return {
          id,
          revision: 1,
          deck: JSON.parse(deckJson) as DeckRecord["deck"],
          meta: summary.meta,
        };
      });
    },

    async head(id) {
      if (!OWN_ID.test(id)) return undefined;
      return locks.run(id, async () => {
        const summary = await readSummary(id);
        return summary === undefined ? undefined : toSummary(summary);
      });
    },

    async get(id) {
      if (!OWN_ID.test(id)) return undefined;
      return locks.run(id, async () => {
        const summary = await readSummary(id);
        if (summary === undefined) return undefined;
        const { slideCount: _slideCount, ...record } = summary;
        void _slideCount;
        return { ...record, deck: await readDeck(id, summary.revision) };
      });
    },

    async update(id, input) {
      if (!OWN_ID.test(id)) return { ok: false, reason: "not-found" };
      return locks.run(id, async () => {
        const current = await readSummary(id);
        if (current === undefined) return { ok: false, reason: "not-found" } as const;
        if (current.revision !== input.expectedRevision) {
          return { ok: false, reason: "conflict" } as const;
        }
        const revision = current.revision + 1;
        const deckJson = JSON.stringify(input.deck);
        const next: Summary = {
          ...current,
          revision,
          meta: {
            ...current.meta,
            updatedAt: new Date(tick(Date.parse(current.meta.updatedAt) + 1)).toISOString(),
          },
          slideCount: input.deck.slides.length,
        };
        await writeAtomic(deckPath(id, revision), deckJson);
        await writeAtomic(recordPath(id), JSON.stringify(next));
        // The commit is done; remove the decks of older revisions and orphans.
        const keep = `deck.${revision}.json`;
        for (const name of await readdir(deckDir(id)).catch(() => [] as string[])) {
          if (/^deck\.\d+\.json(\.tmp-.*)?$/.test(name) && name !== keep) {
            await rm(join(deckDir(id), name), { force: true }).catch(() => undefined);
          }
        }
        const { slideCount: _slideCount, ...record } = next;
        void _slideCount;
        return { ok: true, record: { ...record, deck: JSON.parse(deckJson) } } as const;
      });
    },

    async delete(id) {
      if (!OWN_ID.test(id)) return false;
      await sweep();
      return locks.run(id, async () => {
        const trash = join(root, `.trash-${randomUUID()}`);
        try {
          await rename(deckDir(id), trash);
        } catch (error) {
          if (isCode(error, "ENOENT", "ENOTDIR")) return false;
          throw error;
        }
        // The deck is gone with the rename; what cleanup leaves behind is swept later.
        await rm(trash, { recursive: true, force: true }).catch(() => undefined);
        return true;
      });
    },

    async list(query, context) {
      let after: string | undefined;
      if (query.cursor !== undefined) {
        // Another principal's cursor is refused exactly like one never issued.
        const entry = cursors.get(query.cursor);
        if (entry === undefined || entry.principal !== context.principal.id) {
          throw new ToolError("mcp/invalid-arguments", "The store did not issue this cursor.");
        }
        after = entry.after;
      }
      const names = await readdir(root).catch((error: unknown) => {
        if (isCode(error, "ENOENT", "ENOTDIR")) return [] as string[];
        throw error;
      });
      const entries: { key: string; summary: Summary }[] = [];
      for (const name of names) {
        if (!OWN_ID.test(name)) continue;
        const summary = await readSummary(name).catch(() => undefined);
        if (summary === undefined) continue;
        const key = `${summary.meta.createdAt}|${summary.id}`;
        if (after === undefined || key > after) entries.push({ key, summary });
      }
      entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const page = entries.slice(0, query.limit);
      const last = page[page.length - 1];
      const decks = page.map((entry) => toSummary(entry.summary));
      if (entries.length <= page.length || last === undefined) return { decks };
      return { decks, nextCursor: issueCursor(context.principal.id, last.key) };
    },

    async putAsset(id, asset) {
      checkAsset(asset);
      if (!OWN_ID.test(id)) return false;
      return locks.run(id, async () => {
        if (!(await exists(recordPath(id)))) return false;
        await mkdir(assetsDir(id), { recursive: true });
        if (await exists(assetPaths(id, asset.ref.id).ref)) return true;
        await writeAsset(assetsDir(id), asset, tick());
        return true;
      });
    },

    async getAsset(id, assetId) {
      if (!OWN_ID.test(id) || !AssetIdSchema.safeParse(assetId).success) return undefined;
      return locks.run(id, async () => {
        const paths = assetPaths(id, assetId);
        if (!(await exists(paths.ref))) return undefined;
        try {
          return new Uint8Array(await readFile(paths.bytes));
        } catch (error) {
          if (isCode(error, "ENOENT")) return undefined;
          throw error;
        }
      });
    },

    async listAssets(id) {
      if (!OWN_ID.test(id)) return [];
      return locks.run(id, async () => {
        const names = await readdir(assetsDir(id)).catch((error: unknown) => {
          if (isCode(error, "ENOENT", "ENOTDIR")) return [] as string[];
          throw error;
        });
        const found: { at: number; ref: AssetRef }[] = [];
        for (const name of names) {
          if (!name.endsWith(".json")) continue;
          if (!AssetIdSchema.safeParse(name.slice(0, -".json".length)).success) continue;
          const raw = await readJson(join(assetsDir(id), name));
          const parsed = AssetFileSchema.safeParse(raw);
          if (!parsed.success)
            throw new Error(`Corrupted asset reference in the deck store: ${id}`);
          found.push(parsed.data);
        }
        found.sort((a, b) => a.at - b.at || (a.ref.id < b.ref.id ? -1 : 1));
        return found.map((entry) => entry.ref);
      });
    },
  };
}
