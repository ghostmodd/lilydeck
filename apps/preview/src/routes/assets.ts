import {
  compareAssetRef,
  createMemoryAssetStore,
  DIAGNOSTIC_CODES,
  type AssetMeta,
  type AssetStore,
  type Diagnostic,
  type DiagnosticCode,
  type Result,
} from "lilideck";
import type { AssetBytes, FileKind } from "#lib/client/worker/protocol.ts";

/**
 * Rebuilds the asset store of a deck that came from the worker. The bytes crossed a realm
 * boundary, so each goes through the gate of a fresh store and must give back exactly
 * its manifest entry (02-assets.md, "Сверка с байтами"). Any gate error, bytes outside
 * the manifest or a manifest asset without bytes rejects the whole file. A deck JSON is
 * the one exception to the last rule: it carries no bytes, and its pictures are shown as
 * placeholders (12-preview-app.md).
 */
export async function restoreAssets(
  kind: FileKind,
  manifest: Readonly<Record<string, AssetMeta>>,
  assets: readonly AssetBytes[],
): Promise<Result<AssetStore>> {
  const store = createMemoryAssetStore();
  const diagnostics: Diagnostic[] = [];
  const received = new Set<string>();
  for (const asset of assets) {
    const path = assetPath(asset.id);
    if (!Object.hasOwn(manifest, asset.id)) {
      diagnostics.push(
        problem("asset/mismatch", `Asset ${asset.id} is not in the manifest.`, path, {
          field: "id",
          expected: null,
          actual: asset.id,
        }),
      );
      continue;
    }
    received.add(asset.id);
    const put = await store.put(asset.bytes);
    diagnostics.push(...put.diagnostics.map((d) => ({ ...d, path })));
    if (put.ok) diagnostics.push(...compareAssetRef(asset.id, manifest[asset.id]!, put.value));
  }
  if (kind !== "json") {
    for (const id of Object.keys(manifest)) {
      if (received.has(id)) continue;
      diagnostics.push(
        problem("asset/missing", `Asset ${id} came without its bytes.`, assetPath(id)),
      );
    }
  }
  return diagnostics.some((d) => d.severity === "error")
    ? { ok: false, diagnostics }
    : { ok: true, value: store, diagnostics };
}

function problem(
  code: DiagnosticCode,
  message: string,
  path: string,
  data?: Record<string, unknown>,
): Diagnostic {
  const base = { code, severity: DIAGNOSTIC_CODES[code].severity, message, path };
  return data === undefined ? base : { ...base, data };
}

/** JSON Pointer to a manifest entry (RFC 6901 escaping). */
function assetPath(id: string): string {
  return `/assets/${id.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}
