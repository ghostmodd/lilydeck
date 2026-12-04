import { DIAGNOSTIC_CODES, type Diagnostic, type DiagnosticCode, type Severity } from "lilideck";

/**
 * Message protocol between the page and the open-file worker. Both directions are
 * checked by the guards below: a message is data from another realm, not a typed value.
 */

/** What the bytes of an opened file turned out to be (12-preview-app.md, "Открыть файл"). */
export type FileKind = "pptx" | "bundle" | "json";

/**
 * The only request. Cancelling has no message: the page terminates the worker, which
 * stops even an import stuck in synchronous parsing (08-security.md, "Рекомендации хосту").
 */
export interface WorkerRequest {
  type: "open";
  id: number;
  bytes: Uint8Array;
}

/** Bytes of one asset as the worker's store holds them, keyed by manifest id. */
export interface AssetBytes {
  id: string;
  bytes: Uint8Array;
}

export interface OpenSuccess {
  type: "result";
  id: number;
  kind: FileKind;
  ok: true;
  /** A deck as the core returned it. The page validates it again before use. */
  deck: unknown;
  assets: AssetBytes[];
  diagnostics: Diagnostic[];
}

export interface OpenFailure {
  type: "result";
  id: number;
  kind: FileKind;
  ok: false;
  diagnostics: Diagnostic[];
  /** A failure outside the core's diagnostics, e.g. a JSON syntax error. */
  error?: string;
}

export type WorkerResponse = OpenSuccess | OpenFailure;

const KINDS: readonly FileKind[] = ["pptx", "bundle", "json"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** A code of the registry, reported with a severity the registry allows for it. */
function isRegistered(code: unknown, severity: unknown): boolean {
  if (typeof code !== "string" || !Object.hasOwn(DIAGNOSTIC_CODES, code)) return false;
  const info: { severity: Severity; alsoSeverity?: Severity } =
    DIAGNOSTIC_CODES[code as DiagnosticCode];
  return severity === info.severity || severity === info.alsoSeverity;
}

export function isDiagnostic(value: unknown): value is Diagnostic {
  return (
    isRecord(value) &&
    isRegistered(value.code, value.severity) &&
    typeof value.message === "string" &&
    (value.path === undefined || typeof value.path === "string") &&
    (value.data === undefined || isRecord(value.data))
  );
}

function isAssetBytes(value: unknown): value is AssetBytes {
  return isRecord(value) && typeof value.id === "string" && value.bytes instanceof Uint8Array;
}

export function isWorkerRequest(value: unknown): value is WorkerRequest {
  return (
    isRecord(value) && value.type === "open" && isId(value.id) && value.bytes instanceof Uint8Array
  );
}

export function isWorkerResponse(value: unknown): value is WorkerResponse {
  if (!isRecord(value) || value.type !== "result" || !isId(value.id)) return false;
  if (!KINDS.includes(value.kind as FileKind)) return false;
  if (!Array.isArray(value.diagnostics) || !value.diagnostics.every(isDiagnostic)) return false;
  if (value.ok === false) return value.error === undefined || typeof value.error === "string";
  return (
    value.ok === true &&
    "deck" in value &&
    Array.isArray(value.assets) &&
    value.assets.every(isAssetBytes)
  );
}
