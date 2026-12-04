/** Worker side of the D9 parity test: runs `importPptx` and posts back what it produced. */
import { importPptx } from "../../src/import/index.ts";

export interface ImportOutcome {
  ok: boolean;
  diagnostics: unknown;
  deck: unknown;
  /** Asset bytes by id, read back from the store the import filled. */
  assets: Record<string, Uint8Array>;
}

/** The comparable outcome of one import; shared by the worker and the main thread. */
export async function runImport(bytes: Uint8Array): Promise<ImportOutcome> {
  const result = await importPptx(bytes);
  const assets: Record<string, Uint8Array> = {};
  if (result.ok) {
    for (const id of Object.keys(result.value.deck.assets)) {
      const stored = await result.value.store.get(id);
      if (stored !== undefined) assets[id] = stored;
    }
  }
  return {
    ok: result.ok,
    diagnostics: result.diagnostics,
    deck: result.ok ? result.value.deck : undefined,
    assets,
  };
}

self.onmessage = async (event: MessageEvent<Uint8Array>) => {
  self.postMessage(await runImport(event.data));
};
