/** 14-mcp.md, "Хранилища и рабочая область": one contract suite for both stores. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileDeckStore } from "../src/node/file_deck_store.ts";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import { runStoreContract } from "./support/store_contract.ts";

runStoreContract("memory", async () => ({ store: createMemoryDeckStore() }));

runStoreContract("disk", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lilideck-store-"));
  return {
    store: createFileDeckStore(join(directory, "decks")),
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
});
