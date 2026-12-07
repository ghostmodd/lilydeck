// First: Zod must be jitless before the core builds its schemas (08-security.md).
import "../zod_jitless.ts";
import { normalize, validate, type AssetStore, type Deck, type Diagnostic } from "lilideck";
import { unpackBundle } from "lilideck/bundle";
import { importPptx } from "lilideck/import";
import { detectFileKind } from "../file_kind.ts";
import { PREVIEW_LIMITS } from "./limits.ts";
import {
  isWorkerRequest,
  type AssetBytes,
  type FileKind,
  type WorkerResponse,
} from "./protocol.ts";

/**
 * Opens a file off the main thread: pptx import, `.lilideck` unpacking or deck JSON
 * validation. The page cancels by terminating the worker.
 */

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  const request = event.data;
  if (!isWorkerRequest(request)) return;
  void open(request.id, request.bytes)
    .catch((error: unknown) => failure(request.id, "pptx", [], String(error)))
    .then((response) => {
      const transfer = response.ok ? response.assets.map((a) => a.bytes.buffer) : [];
      // The options form of postMessage is valid in workers and types against the DOM lib.
      self.postMessage(response, { transfer });
    });
});

async function open(id: number, bytes: Uint8Array): Promise<WorkerResponse> {
  const kind = detectFileKind(bytes);
  if (kind === "json") return openJson(id, bytes);
  const options = { limits: PREVIEW_LIMITS };
  const result =
    kind === "pptx" ? await importPptx(bytes, options) : await unpackBundle(bytes, options);
  if (!result.ok) return failure(id, kind, result.diagnostics);
  const { deck, store } = result.value;
  return success(id, kind, deck, await collectAssets(deck, store), result.diagnostics);
}

function openJson(id: number, bytes: Uint8Array): WorkerResponse {
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    return failure(id, "json", [], error instanceof Error ? error.message : String(error));
  }
  const result = validate(input);
  if (!result.ok) return failure(id, "json", result.diagnostics);
  return success(id, "json", normalize(result.value), [], result.diagnostics);
}

/** Copies of the bytes of every manifest asset the store holds; missing ones stay placeholders. */
async function collectAssets(deck: Deck, store: AssetStore): Promise<AssetBytes[]> {
  const assets: AssetBytes[] = [];
  for (const id of Object.keys(deck.assets)) {
    const bytes = await store.get(id);
    if (bytes) assets.push({ id, bytes: bytes.slice() });
  }
  return assets;
}

function success(
  id: number,
  kind: FileKind,
  deck: Deck,
  assets: AssetBytes[],
  diagnostics: Diagnostic[],
): WorkerResponse {
  return { type: "result", id, kind, ok: true, deck, assets, diagnostics };
}

function failure(
  id: number,
  kind: FileKind,
  diagnostics: Diagnostic[],
  error?: string,
): WorkerResponse {
  return error === undefined
    ? { type: "result", id, kind, ok: false, diagnostics }
    : { type: "result", id, kind, ok: false, diagnostics, error };
}
