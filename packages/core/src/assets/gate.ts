import { z } from "zod";
import { createSink, fail, type DiagnosticSink } from "../diagnostics/result.ts";
import type { Result } from "../diagnostics/types.ts";
import type { AssetMeta } from "../schema/asset.ts";
import { parseLimits } from "../schema/limit_options.ts";
import { hostObject, parseOptions } from "../schema/options.ts";
import { detectFormat } from "./formats.ts";
import { assetId } from "./hash.ts";
import { DEFAULT_ASSET_LIMITS } from "./limits.ts";
import type { AssetGateOptions, AssetLimits, AssetRef, ImageProcessor } from "./types.ts";

/** `AssetGateOptions` checked like any input (`schema/options.ts`). */
const AssetGateOptionsSchema = z.strictObject({
  limits: z.unknown().optional(),
  processor: hostObject<ImageProcessor>("an ImageProcessor", ["convert"]).optional(),
});

/** An admitted asset: its reference and the cleaned bytes the id was computed from. */
export interface AdmittedAsset {
  ref: AssetRef;
  bytes: Uint8Array;
}

/**
 * The gate (02-assets.md, "Ворота"): the only way bytes enter an asset store. Steps run
 * in order and the first error stops admission: size, type by signature (with one
 * conversion by the host processor), structure walk, pixel limits, cleaning, orientation,
 * hash. Idempotent: cleaned bytes pass unchanged and get the same id.
 *
 * Never throws on input; an exception thrown by the host processor, or a result that is
 * not a `Uint8Array`, counts as a failed conversion, and converted bytes pass the gate
 * again. Invalid options are `schema/*` diagnostics with `data.source = "options"`.
 * Rejects with `TypeError` if `bytes` is not a `Uint8Array` or `options` is neither
 * `undefined` nor an object (caller bugs).
 */
export async function admitAsset(
  bytes: Uint8Array,
  options?: AssetGateOptions,
): Promise<Result<AdmittedAsset>> {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("admitAsset: bytes must be a Uint8Array");
  const checked = parseOptions("admitAsset", AssetGateOptionsSchema, options);
  if (!checked.ok) return fail(checked.diagnostics);
  const limits = parseLimits(DEFAULT_ASSET_LIMITS, checked.value.limits);
  if (!limits.ok) return fail(limits.diagnostics);
  const sink = createSink();
  const admitted = await admit(bytes, limits.value, checked.value.processor, sink);
  return admitted === undefined ? fail([...sink.diagnostics]) : sink.result(admitted);
}

async function admit(
  bytes: Uint8Array,
  limits: AssetLimits,
  processor: ImageProcessor | undefined,
  sink: DiagnosticSink,
): Promise<AdmittedAsset | undefined> {
  // 1. Size.
  if (bytes.length > limits.maxBytes) {
    sink.add(
      "asset/too-large",
      `Image is ${bytes.length} bytes; the limit is ${limits.maxBytes}.`,
      {
        data: { bytes: bytes.length, maxBytes: limits.maxBytes },
      },
    );
    return undefined;
  }

  // 2. Type by signature; one conversion by the host processor.
  const format = detectFormat(bytes);
  if (format === undefined) {
    const converted = processor === undefined ? undefined : await convert(processor, bytes);
    if (converted === undefined) {
      sink.add("asset/unsupported-type", "Image format is not PNG, JPEG or GIF.");
      return undefined;
    }
    const inner = createSink();
    const admitted = await admit(converted, limits, undefined, inner);
    if (admitted !== undefined) {
      sink.add("asset/converted", `Image converted to ${admitted.ref.meta.type} by the host.`, {
        data: { type: admitted.ref.meta.type },
      });
    }
    sink.pushAll(inner.diagnostics);
    return admitted;
  }

  // 3. Structure walk.
  const walked = format.walk(bytes);
  if (!walked.ok) {
    sink.add("asset/corrupt", `Corrupt ${format.type} file: ${walked.problem}.`, {
      data: { type: format.type, problem: walked.problem },
    });
    return undefined;
  }

  // 4. Dimensions.
  const { width, height, canvas } = walked.image;
  const tooLarge = (w: number, h: number) =>
    w > limits.maxDimension || h > limits.maxDimension || w * h > limits.maxPixels;
  if (tooLarge(width, height) || tooLarge(canvas.width, canvas.height)) {
    sink.add("asset/too-many-pixels", `Image is ${width}×${height} pixels; over the limits.`, {
      data: {
        width,
        height,
        maxPixels: limits.maxPixels,
        maxDimension: limits.maxDimension,
      },
    });
    return undefined;
  }

  // 5–6. Cleaning; orientation is read from the cleaned EXIF.
  const cleaned = walked.image.clean();
  if (cleaned.removed.length > 0) {
    sink.add("asset/metadata-removed", `Removed from the image: ${cleaned.removed.join(", ")}.`, {
      data: { removed: [...cleaned.removed] },
    });
  }

  // 7. Hash.
  const meta: AssetMeta = { type: format.type, bytes: cleaned.bytes.length, width, height };
  if (cleaned.orientation !== undefined) meta.orientation = cleaned.orientation;
  return { ref: { id: await assetId(cleaned.bytes), meta }, bytes: cleaned.bytes };
}

async function convert(
  processor: ImageProcessor,
  bytes: Uint8Array,
): Promise<Uint8Array | undefined> {
  try {
    const result = await processor.convert(bytes.slice());
    return result instanceof Uint8Array ? result : undefined;
  } catch {
    return undefined;
  }
}
