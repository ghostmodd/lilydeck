/**
 * File names of `deck_export` (14-mcp.md, `deck_export`, "Имя", "Имена устройств Windows",
 * "Имя по умолчанию").
 *
 * A name is 1–100 characters and at most 200 UTF-8 bytes: Unicode letters and digits,
 * space, `.`, `_`, `-`. It does not start with a dot and does not end with a dot or a
 * space. The part before the first dot, without trailing spaces, is not a Windows device
 * name (`CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, also with `¹ ² ³`) in
 * any case. The format extension at the end of a given name is dropped and written again
 * by the server.
 */
import { ToolError } from "../../errors.ts";

export type ExportFormat = "pptx" | "lilideck";

export const EXPORT_EXTENSIONS: Readonly<Record<ExportFormat, string>> = Object.freeze({
  pptx: ".pptx",
  lilideck: ".lilideck",
});

export const EXPORT_MIME_TYPES: Readonly<Record<ExportFormat, string>> = Object.freeze({
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  lilideck: "application/vnd.lilideck+zip",
});

const MAX_NAME = 100;
const MAX_NAME_BYTES = 200;
const ALLOWED = /^[\p{L}\p{N} ._-]+$/u;
const DEVICE = /^(CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])$/i;

/**
 * Longest `name` argument worth reading: a valid stem has at most 100 UTF-16 units (a
 * letter outside the BMP takes 4 bytes, so 200 bytes hold 50 of them), plus an extension.
 */
export const MAX_NAME_ARGUMENT =
  MAX_NAME + Math.max(...Object.values(EXPORT_EXTENSIONS).map((ext) => ext.length));

const encoder = new TextEncoder();
const utf8Length = (text: string) => encoder.encode(text).length;

/** True when the name is a Windows device: the part before the first dot, trailing spaces off. */
const isDeviceName = (stem: string) => DEVICE.test((stem.split(".")[0] ?? "").replace(/ +$/, ""));

/** Why a stem (a name without the extension) is not allowed, or `undefined`. */
export function exportNameProblem(stem: string): { reason: string; message: string } | undefined {
  const length = Array.from(stem).length;
  if (length === 0 || length > MAX_NAME) {
    return { reason: "length", message: `A name has 1–${MAX_NAME} characters.` };
  }
  if (utf8Length(stem) > MAX_NAME_BYTES) {
    return { reason: "bytes", message: `A name has at most ${MAX_NAME_BYTES} bytes in UTF-8.` };
  }
  if (!ALLOWED.test(stem)) {
    return {
      reason: "characters",
      message: "Only letters, digits, space, '.', '_' and '-' are allowed.",
    };
  }
  if (stem.startsWith("."))
    return { reason: "leading-dot", message: "A name must not start with a dot." };
  if (stem.endsWith(".") || stem.endsWith(" ")) {
    return {
      reason: "trailing-dot-or-space",
      message: "A name must not end with a dot or a space.",
    };
  }
  if (isDeviceName(stem)) {
    return { reason: "device-name", message: "A Windows device name is not allowed." };
  }
  return undefined;
}

/** The file name for a `name` argument: checked, with the format extension written once. */
export function exportFileName(name: string, format: ExportFormat): string {
  const extension = EXPORT_EXTENSIONS[format];
  const stem = name.toLowerCase().endsWith(extension) ? name.slice(0, -extension.length) : name;
  const problem = exportNameProblem(stem);
  if (problem !== undefined) {
    throw new ToolError("mcp/invalid-arguments", `Invalid export name: ${problem.message}`, {
      diagnostics: [
        {
          code: "mcp/invalid-arguments",
          severity: "error",
          path: "/name",
          message: problem.message,
          data: { reason: problem.reason },
        },
      ],
    });
  }
  return stem + extension;
}

/** The longest prefix of `text` with at most 100 code points and 200 UTF-8 bytes. */
function cut(text: string): string {
  let result = "";
  let count = 0;
  let bytes = 0;
  for (const char of text) {
    const size = utf8Length(char);
    if (count === MAX_NAME || bytes + size > MAX_NAME_BYTES) break;
    result += char;
    count++;
    bytes += size;
  }
  return result;
}

/**
 * The default file name from the deck title: characters that are not allowed become `-`,
 * spaces and dots at the edges are trimmed, the length is cut to 100 code points and 200
 * UTF-8 bytes. Without a title, with no letter or digit left, or with a device name, it is
 * `deck-<deckId>`.
 */
export function defaultExportFileName(
  title: string | undefined,
  deckId: string,
  format: ExportFormat,
): string {
  const replaced = Array.from(title ?? "", (char) => (ALLOWED.test(char) ? char : "-")).join("");
  const trim = (value: string) => value.replace(/^[ .]+|[ .]+$/g, "");
  const stem = trim(cut(trim(replaced)));
  const usable = /[\p{L}\p{N}]/u.test(stem) && exportNameProblem(stem) === undefined;
  return (usable ? stem : `deck-${deckId}`) + EXPORT_EXTENSIONS[format];
}
