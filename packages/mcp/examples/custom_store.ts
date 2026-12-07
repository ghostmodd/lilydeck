/**
 * Skeletons of host storage: a `DeckStore` that wraps another store and shows decks only
 * to their owner, and a `Workspace` that gives every principal a directory of its own.
 *
 * Every store and workspace call receives the caller (`StoreContext.principal`,
 * `CallContext.principal`), so a host can partition its data below the server. The server
 * does not need it with `ownerPolicy()` (the default `authorize`); it is defence in depth,
 * and the way to give each tenant its own database or bucket.
 *
 * Note the contract: `list` may return fewer than `limit` decks and still return a
 * `nextCursor` (the server asks for up to five pages), `head`/`get` of a deck the caller
 * may not see answer `undefined`, exactly like a missing deck.
 */
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  createLilideckMcp,
  createMemoryDeckStore,
  type Authenticate,
  type DeckStore,
  type DeckSummary,
  type LilideckMcp,
  type StoreContext,
  type Workspace,
} from "lilideck-mcp";
import { createFileWorkspace } from "lilideck-mcp/node";

/** Decks of other principals do not exist for this store. */
export function scopeByPrincipal(inner: DeckStore): DeckStore {
  const owns = (summary: DeckSummary | undefined, { principal }: StoreContext): boolean =>
    summary?.meta.owner === principal.id;
  const visible = async (id: string, context: StoreContext): Promise<boolean> =>
    owns(await inner.head(id, context), context);

  return {
    create: (input, context) => inner.create(input, context), // `input.owner` is the caller
    head: async (id, context) => {
      const summary = await inner.head(id, context);
      return owns(summary, context) ? summary : undefined;
    },
    get: async (id, context) => ((await visible(id, context)) ? inner.get(id, context) : undefined),
    update: async (id, input, context) =>
      (await visible(id, context))
        ? inner.update(id, input, context)
        : { ok: false, reason: "not-found" },
    delete: async (id, context) => (await visible(id, context)) && inner.delete(id, context),
    list: async (query, context) => {
      const page = await inner.list(query, context);
      return { ...page, decks: page.decks.filter((summary) => owns(summary, context)) };
    },
    putAsset: async (id, asset, context) =>
      (await visible(id, context)) && inner.putAsset(id, asset, context),
    getAsset: async (id, assetId, context) =>
      (await visible(id, context)) ? inner.getAsset(id, assetId, context) : undefined,
    listAssets: async (id, context) =>
      (await visible(id, context)) ? inner.listAssets(id, context) : [],
  };
}

/**
 * One file workspace per principal under `base`. The directory name is a digest of the
 * principal id: ids are free text and may contain separators or `..`.
 */
export function perPrincipalWorkspace(base: string): Workspace {
  const workspaces = new Map<string, Promise<Workspace>>();
  const of = ({ principal }: { principal: { id: string } }): Promise<Workspace> => {
    const name = createHash("sha256").update(principal.id).digest("hex").slice(0, 32);
    let workspace = workspaces.get(name);
    if (workspace === undefined) {
      const root = join(base, name);
      workspace = mkdir(root, { recursive: true }).then(() => createFileWorkspace(root));
      workspaces.set(name, workspace);
    }
    return workspace;
  };
  return {
    read: async (ref, options, context) => (await of(context)).read(ref, options, context),
    write: async (file, context) => (await of(context)).write(file, context),
  };
}

/** The wiring: any `authenticate`, the two wrappers over an in-memory store and a directory. */
export function createScopedMcp(authenticate: Authenticate, workspaceBase: string): LilideckMcp {
  return createLilideckMcp({
    store: scopeByPrincipal(createMemoryDeckStore()),
    workspace: perPrincipalWorkspace(workspaceBase),
    auth: { authenticate },
  });
}
