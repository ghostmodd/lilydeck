/**
 * 14-mcp.md, "Хранилища и рабочая область": the on-disk store (the shared contract suite
 * runs in `test/store_contract.test.ts`). Restart, ids of a foreign shape, leftovers,
 * corrupted files, and the store behind the real server.
 */
import { randomUUID } from "node:crypto";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToolError } from "../../src/errors.ts";
import { createFileDeckStore } from "../../src/node/file_deck_store.ts";
import { connect, expectOk } from "../support/harness.ts";
import { makePng, semanticExampleOps } from "../support/fixtures.ts";
import { asset, context, deckWithSlides } from "../support/store_contract.ts";

let base: string;
let directory: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "lilydeck-file-store-"));
  directory = join(base, "decks");
});
afterEach(() => rm(base, { recursive: true, force: true }));

/** Every path under `root`, relative, directories with a trailing slash. */
async function tree(root: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`;
    found.push(entry.isDirectory() ? `${path}/` : path);
    if (entry.isDirectory()) found.push(...(await tree(root, `${path}/`)));
  }
  return found.sort();
}

/** Moves the modification time of a path eleven minutes back: past the sweep's threshold. */
async function age(path: string): Promise<void> {
  const past = new Date(Date.now() - 11 * 60 * 1000);
  await utimes(path, past, past);
}

describe("createFileDeckStore", () => {
  it("survives a restart: decks, revisions, order and assets", async () => {
    const first = createFileDeckStore(directory);
    const picture = await asset(makePng(3, 3));
    const a = await first.create(
      { deck: deckWithSlides(1), title: "A", owner: "alice", assets: [picture] },
      context,
    );
    const b = await first.create({ deck: deckWithSlides(2), owner: "bob", assets: [] }, context);
    await first.update(a.id, { deck: deckWithSlides(4), expectedRevision: 1 }, context);

    const second = createFileDeckStore(directory);
    const reread = await second.get(a.id, context);
    expect(reread?.revision).toBe(2);
    expect(reread?.deck.slides).toHaveLength(4);
    expect(reread?.meta.title).toBe("A");
    expect(await second.listAssets(a.id, context)).toEqual([picture.ref]);
    expect(await second.getAsset(a.id, picture.ref.id, context)).toEqual(picture.bytes);
    expect((await second.list({ limit: 10 }, context)).decks.map((d) => d.id)).toEqual([
      a.id,
      b.id,
    ]);
    const again = await second.update(
      a.id,
      { deck: deckWithSlides(1), expectedRevision: 2 },
      context,
    );
    expect(again.ok && again.record.revision).toBe(3);
  });

  it("does not know ids of a foreign shape and creates nothing on disk for them", async () => {
    const store = createFileDeckStore(directory);
    await store.create({ deck: deckWithSlides(1), owner: "alice", assets: [] }, context);
    // A sibling directory that a path built from `../x` would hit.
    await mkdir(join(base, "x"));
    await writeFile(join(base, "x", "keep.txt"), "keep");
    const before = await tree(base);
    const picture = await asset();
    const foreign = [
      "../x",
      "..",
      ".",
      "NUL",
      "a/b",
      "a\\b",
      "",
      "x".repeat(16),
      "d_" + "a".repeat(15),
      "d_" + "a".repeat(17),
      "D_" + "a".repeat(16),
      "d_aaaaaaaaaaaaaaa/",
      "d_aaaaaaaaaaaaaaa\0",
    ];
    for (const id of foreign) {
      expect(await store.head(id, context), id).toBeUndefined();
      expect(await store.get(id, context), id).toBeUndefined();
      expect(
        await store.update(id, { deck: deckWithSlides(1), expectedRevision: 1 }, context),
      ).toEqual({
        ok: false,
        reason: "not-found",
      });
      expect(await store.delete(id, context), id).toBe(false);
      expect(await store.putAsset(id, picture, context), id).toBe(false);
      expect(await store.getAsset(id, picture.ref.id, context), id).toBeUndefined();
      expect(await store.listAssets(id, context), id).toEqual([]);
    }
    expect(await tree(base)).toEqual(before);
  });

  it("does not read a deck planted at a path built from an id of a foreign shape", async () => {
    const store = createFileDeckStore(directory);
    const picture = await asset();
    const real = await store.create(
      { deck: deckWithSlides(2), owner: "alice", assets: [picture] },
      context,
    );
    // Complete copies of a real deck directory, in the store's own layout, where a path built
    // from each foreign id would point: a sibling of the store and entries inside it.
    const foreign = [
      "../evil",
      "evil",
      "NUL",
      "x".repeat(16),
      "d_" + "a".repeat(15),
      "d_" + "a".repeat(17),
      "D_" + "b".repeat(16),
      "d_" + "c".repeat(15) + "/",
      "./" + real.id,
      real.id + "/.",
    ];
    for (const id of foreign) {
      await cp(join(directory, real.id), join(directory, id), {
        recursive: true,
        force: false,
      }).catch(
        () => undefined, // the last two are the real deck itself
      );
    }
    const before = await tree(base);
    for (const id of foreign) {
      expect(await store.head(id, context), id).toBeUndefined();
      expect(await store.get(id, context), id).toBeUndefined();
      expect(await store.getAsset(id, picture.ref.id, context), id).toBeUndefined();
      expect(await store.listAssets(id, context), id).toEqual([]);
      expect(await store.putAsset(id, await asset(makePng(5, 5)), context), id).toBe(false);
      expect(
        await store.update(id, { deck: deckWithSlides(1), expectedRevision: 1 }, context),
        id,
      ).toEqual({ ok: false, reason: "not-found" });
      expect(await store.delete(id, context), id).toBe(false);
    }
    expect(await tree(base)).toEqual(before);
    // The real deck is still there and untouched.
    expect((await store.head(real.id, context))?.revision).toBe(1);
    expect((await store.list({ limit: 50 }, context)).decks.map((d) => d.id)).toEqual([real.id]);
  });

  it("remembers a bounded number of cursors per principal and forgets the oldest first", async () => {
    const store = createFileDeckStore(directory);
    for (let i = 0; i < 2; i++) {
      await store.create({ deck: deckWithSlides(1), owner: "alice", assets: [] }, context);
    }
    const issued: string[] = [];
    for (let i = 0; i < 101; i++) {
      issued.push((await store.list({ limit: 1 }, context)).nextCursor as string);
    }
    expect(new Set(issued).size).toBe(101);
    const oldest = await store
      .list({ limit: 1, cursor: issued[0] as string }, context)
      .catch((error: unknown) => error);
    expect(oldest).toBeInstanceOf(ToolError);
    expect((oldest as ToolError).code).toBe("mcp/invalid-arguments");
    expect(
      (await store.list({ limit: 1, cursor: issued[1] as string }, context)).decks,
    ).toHaveLength(1);
    expect(
      (await store.list({ limit: 1, cursor: issued[100] as string }, context)).decks,
    ).toHaveLength(1);
  });

  it("does not read a path built from an asset id", async () => {
    const store = createFileDeckStore(directory);
    const record = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [await asset()] },
      context,
    );
    expect(await store.getAsset(record.id, "../../record", context)).toBeUndefined();
    expect(await store.getAsset(record.id, "../record.json", context)).toBeUndefined();
  });

  it("does not touch the disk until something is written, and leaves no temporary files", async () => {
    const store = createFileDeckStore(directory);
    expect(await store.list({ limit: 5 }, context)).toEqual({ decks: [] });
    await expect(stat(directory)).rejects.toThrow();

    const a = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [await asset(makePng(3, 3))] },
      context,
    );
    const b = await store.create({ deck: deckWithSlides(1), owner: "alice", assets: [] }, context);
    await store.update(a.id, { deck: deckWithSlides(2), expectedRevision: 1 }, context);
    await store.update(a.id, { deck: deckWithSlides(3), expectedRevision: 2 }, context);
    await store.update(a.id, { deck: deckWithSlides(3), expectedRevision: 1 }, context);
    await store.putAsset(b.id, await asset(makePng(4, 4)), context);
    await store.putAsset(b.id, await asset(makePng(4, 4)), context);
    await store.delete(b.id, context);

    expect(await readdir(directory)).toEqual([a.id]);
    const files = await tree(directory);
    expect(files.filter((name) => name.includes("tmp") || name.includes("trash"))).toEqual([]);
    expect(files).toContain(`${a.id}/record.json`);
    expect(files).toContain(`${a.id}/deck.3.json`);
    expect(files).not.toContain(`${a.id}/deck.2.json`);
    expect(
      files.filter((name) => name.startsWith(`${a.id}/assets/`) && !name.endsWith("/")),
    ).toHaveLength(2);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a delete whose cleanup fails still succeeds; the leftover is swept by the next create",
    async () => {
      const store = createFileDeckStore(directory);
      const record = await store.create(
        { deck: deckWithSlides(1), owner: "alice", assets: [await asset()] },
        context,
      );
      // The asset files cannot be removed: the cleanup after the rename fails.
      const locked = join(directory, record.id, "assets");
      await chmod(locked, 0o500);
      try {
        expect(await store.delete(record.id, context)).toBe(true);
        expect(await store.head(record.id, context)).toBeUndefined();
        expect(await store.delete(record.id, context)).toBe(false);
        const left = (await readdir(directory)).filter((name) => name.startsWith(".trash-"));
        expect(left).toHaveLength(1);
        await chmod(join(directory, left[0] as string, "assets"), 0o700);
        // A fresh leftover may belong to another instance: only an old one is swept.
        const fresh = await store.create(
          { deck: deckWithSlides(1), owner: "alice", assets: [] },
          context,
        );
        expect((await readdir(directory)).sort()).toEqual([left[0], fresh.id].sort());
        await age(join(directory, left[0] as string));
      } finally {
        await chmod(locked, 0o700).catch(() => undefined);
      }
      const next = await store.create(
        { deck: deckWithSlides(1), owner: "alice", assets: [] },
        context,
      );
      expect((await readdir(directory)).filter((name) => name.startsWith("."))).toEqual([]);
      expect(await readdir(directory)).toContain(next.id);
    },
  );

  it("sweeps only its own leftovers older than ten minutes and nothing else", async () => {
    const store = createFileDeckStore(directory);
    await mkdir(directory, { recursive: true });
    const outside = join(base, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "precious.txt"), "keep");
    const planted = async (name: string, old: boolean) => {
      await mkdir(join(directory, name));
      await writeFile(join(directory, name, "file"), "x");
      if (old) await age(join(directory, name));
    };
    const oldTmp = `.tmp-${randomUUID()}`;
    const oldTrash = `.trash-${randomUUID()}`;
    const freshTmp = `.tmp-${randomUUID()}`;
    const kept = [
      ".tmp-user-data",
      ".trash-notes",
      `.tmp-${randomUUID().toUpperCase()}`,
      `.tmp-${randomUUID()}-x`,
      freshTmp,
    ];
    await planted(oldTmp, true);
    await planted(oldTrash, true);
    for (const name of kept) await planted(name, name !== freshTmp);
    // An old file and an old link of the store's shape are not its directories either.
    const oldFile = `.trash-${randomUUID()}`;
    await writeFile(join(directory, oldFile), "x");
    await age(join(directory, oldFile));
    const oldLink = `.tmp-${randomUUID()}`;
    await symlink(outside, join(directory, oldLink));

    const record = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [] },
      context,
    );
    expect((await readdir(directory)).sort()).toEqual(
      [...kept, oldFile, oldLink, record.id].sort(),
    );
    expect(await readdir(join(directory, ".tmp-user-data"))).toEqual(["file"]);
    expect(await readdir(outside)).toEqual(["precious.txt"]);
  });

  it("two instances on one directory create at the same time without harm", async () => {
    const first = createFileDeckStore(directory);
    const second = createFileDeckStore(directory);
    const pictures = await Promise.all(
      Array.from({ length: 20 }, (_, n) => asset(makePng(3 + n, 3))),
    );
    // The second instance builds decks while the first creates and deletes (each sweeps).
    let building = true;
    const churn = (async () => {
      const made: string[] = [];
      while (building) {
        const record = await first.create(
          { deck: deckWithSlides(1), owner: "alice", assets: [] },
          context,
        );
        made.push(record.id);
        await first.delete(record.id, context);
      }
      return made;
    })();
    const ids: string[] = [];
    try {
      for (let i = 0; i < 20; i++) {
        const record = await second.create(
          { deck: deckWithSlides(1), owner: "alice", assets: pictures },
          context,
        );
        ids.push(record.id);
      }
    } finally {
      building = false;
    }
    expect((await churn).length).toBeGreaterThan(0);
    for (const id of ids) {
      expect((await first.listAssets(id, context)).map((ref) => ref.id)).toEqual(
        pictures.map((picture) => picture.ref.id),
      );
    }
    expect((await readdir(directory)).filter((name) => name.startsWith("."))).toEqual([]);
  });

  it("keeps the summary apart from the deck: head works without the deck file", async () => {
    const store = createFileDeckStore(directory);
    const record = await store.create(
      { deck: deckWithSlides(2), owner: "alice", assets: [] },
      context,
    );
    await rm(join(directory, record.id, "deck.1.json"));
    expect((await store.head(record.id, context))?.slideCount).toBe(2);
    await expect(store.get(record.id, context)).rejects.toThrow();
  });

  it("reports a corrupted record as a store failure, not as a missing deck", async () => {
    const store = createFileDeckStore(directory);
    const good = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [] },
      context,
    );
    const bad = await store.create(
      { deck: deckWithSlides(1), owner: "alice", assets: [] },
      context,
    );
    await writeFile(join(directory, bad.id, "record.json"), "{ not json");
    for (const run of [
      () => store.head(bad.id, context),
      () => store.get(bad.id, context),
      () => store.update(bad.id, { deck: deckWithSlides(1), expectedRevision: 1 }, context),
    ]) {
      const error = await run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
    }
    // The list is not held hostage by one broken deck.
    expect((await store.list({ limit: 10 }, context)).decks.map((d) => d.id)).toEqual([good.id]);
    // A record that parses but has the wrong shape is corrupted too.
    await writeFile(join(directory, bad.id, "record.json"), JSON.stringify({ id: bad.id }));
    await expect(store.head(bad.id, context)).rejects.toThrow();
    // A date of the right form that is not a date: as strict as the server's check.
    const summary = await store.head(good.id, context);
    await writeFile(
      join(directory, bad.id, "record.json"),
      JSON.stringify({
        ...summary,
        id: bad.id,
        meta: { ...summary?.meta, createdAt: "2026-13-45T99:99:99Z" },
      }),
    );
    await expect(store.head(bad.id, context)).rejects.toThrow(/Corrupted/);
  });

  it("serializes concurrent updates of one deck and keeps revisions consecutive", async () => {
    const store = createFileDeckStore(directory);
    const record = await store.create({ deck: deckWithSlides(1), owner: "a", assets: [] }, context);
    let revision = 1;
    for (let round = 0; round < 5; round++) {
      const answers = await Promise.all(
        [1, 2, 3].map((n) =>
          store.update(record.id, { deck: deckWithSlides(n), expectedRevision: revision }, context),
        ),
      );
      expect(answers.filter((a) => a.ok)).toHaveLength(1);
      revision++;
    }
    expect((await store.head(record.id, context))?.revision).toBe(6);
  });

  it("rejects bad constructor arguments", () => {
    expect(() => createFileDeckStore("")).toThrow(TypeError);
    expect(() => createFileDeckStore(null as never)).toThrow(TypeError);
  });
});

describe("the file store behind the server", () => {
  it("creates, outlines, applies, lists and deletes through the real protocol", async () => {
    const store = createFileDeckStore(directory);
    const session = await connect({ store });
    try {
      const created = expectOk(await session.call("deck_create", { title: "On disk" }));
      expect(created.deckId).toMatch(/^d_[A-Za-z0-9_-]{16}$/);
      const outline = expectOk(await session.call("deck_outline", { deckId: created.deckId }));
      expect(outline).toMatchObject({ deckId: created.deckId, revision: 1, title: "On disk" });

      const applied = expectOk(
        await session.call("deck_apply", {
          deckId: created.deckId,
          ops: semanticExampleOps(),
          expectedRevision: 1,
        }),
      );
      expect(applied.revision).toBe(2);
      expect(applied.changed).toBe(true);

      const listed = expectOk(await session.call("deck_list", {}));
      expect(listed.decks).toHaveLength(1);
      expect(listed.decks[0]).toMatchObject({ deckId: created.deckId, revision: 2 });

      // A second server over the same directory sees the deck: "restart".
      const restarted = await connect({ store: createFileDeckStore(directory) });
      try {
        const again = expectOk(await restarted.call("deck_outline", { deckId: created.deckId }));
        expect(again.revision).toBe(2);
        expect(again.slideCount).toBe(applied.slideCount);
      } finally {
        await restarted.close();
      }

      expectOk(await session.call("deck_delete", { deckId: created.deckId }));
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it("answers mcp/deck-not-found for an id of a foreign shape without touching the disk", async () => {
    const session = await connect({ store: createFileDeckStore(directory) });
    try {
      const outcome = await session.call("deck_outline", { deckId: "a".repeat(18) });
      expect(outcome.ok).toBe(false);
      await expect(stat(directory)).rejects.toThrow();
    } finally {
      await session.close();
    }
  });
});
