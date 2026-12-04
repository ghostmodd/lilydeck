import { pointer } from "../diagnostics/pointer.ts";
import { diagnostic } from "../diagnostics/result.ts";
import type { Diagnostic } from "../diagnostics/types.ts";
import type { AssetMeta } from "../schema/asset.ts";
import { equalBytes } from "./bytes.ts";
import { admitAsset } from "./gate.ts";
import { assetId } from "./hash.ts";
import type { AssetLimits, AssetRef } from "./types.ts";

/** Fields of `AssetMeta` in the order they are compared; `data.field` names the first difference. */
const META_FIELDS = ["type", "bytes", "width", "height", "orientation"] as const;

/**
 * Checks asset bytes against the manifest entry `id` → `meta` (02-assets.md, "Сверка с
 * байтами"). The bytes pass the gate; they must already be clean, so their own hash must
 * equal `id`, and every computed `AssetMeta` field must equal `meta`. Returns the gate
 * errors or one `asset/mismatch` (path `/assets/<id>`, `data.field`); empty if they agree.
 * Metadata are never corrected silently. Never throws on input.
 */
export async function verifyAssetBytes(
  id: string,
  meta: AssetMeta,
  bytes: Uint8Array,
  options: { limits?: Partial<AssetLimits> } = {},
): Promise<Diagnostic[]> {
  const path = pointer("assets", id);
  const admitted = await admitAsset(
    bytes,
    options.limits === undefined ? {} : { limits: options.limits },
  );
  if (!admitted.ok) return admitted.diagnostics.map((d) => ({ ...d, path }));
  const clean = equalBytes(admitted.value.bytes, bytes);
  const actualId = clean ? admitted.value.ref.id : await assetId(bytes);
  return compareAssetRef(id, meta, { id: actualId, meta: admitted.value.ref.meta });
}

/**
 * Compares a reference computed by the gate with the manifest entry `id` → `meta`.
 * Returns one `asset/mismatch` for the first difference, or nothing.
 */
export function compareAssetRef(id: string, meta: AssetMeta, computed: AssetRef): Diagnostic[] {
  const path = pointer("assets", id);
  if (computed.id !== id) return [mismatch(path, "id", id, computed.id)];
  for (const field of META_FIELDS) {
    if (meta[field] !== computed.meta[field]) {
      return [mismatch(path, field, meta[field], computed.meta[field])];
    }
  }
  return [];
}

function mismatch(path: string, field: string, expected: unknown, actual: unknown): Diagnostic {
  return diagnostic(
    "asset/mismatch",
    `Asset bytes do not match the manifest: ${field} is ${String(actual)}, the manifest says ${String(expected)}.`,
    { path, data: { field, expected: expected ?? null, actual: actual ?? null } },
  );
}
