/**
 * File workspace (14-mcp.md, "Рабочая область", "Файловая рабочая область").
 *
 * - A reference is a path relative to the root. It is rejected (`undefined`) when it is
 *   absolute or leaves the root after normalization.
 * - Before reading, the path is resolved through `realpath` and accepted only if the path
 *   from the real root to the real target is neither `..`-led nor absolute. This compares
 *   path segments, never string prefixes: `/w/space2` is not inside `/w/space`. A symlink
 *   that points outside is not read. A file named `..x` is inside; only the segment `..`
 *   leaves the root.
 * - Only regular files are read: a FIFO or a device is refused before `open`, which also
 *   never blocks (`O_NONBLOCK`). The size is checked before reading and bounds the read
 *   itself; a larger file is `ToolError` `mcp/limit-exceeded` (`data.limit: "maxFileBytes"`).
 * - A missing file, a directory, a foreign file are all just `undefined`.
 * - `write` writes straight into the root. Without `overwrite` the file is created exclusively;
 *   an existing file with the same bytes is a success, any other existing file is `undefined`.
 *   With `overwrite` a temporary file replaces it by rename. A name with a separator, or `.`/`..`, is
 *   a bug of the caller (the server validated it) and throws a plain `Error`.
 * - The root is checked at creation: it must exist and be a directory (`TypeError` otherwise).
 *   If it disappears later, `read` answers `undefined` and `write` throws.
 */
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import {
  constants,
  lstat,
  open,
  realpath,
  rename,
  rm,
  stat,
  type FileHandle,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import { ToolError } from "../errors.ts";
import { isCode } from "./errno.ts";
import type { Workspace } from "../types.ts";

/** True when `target` is inside `root` (or is the root): compares path segments. */
export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Reads up to `limit + 1` bytes of an open file; the caller compares the length with `limit`. */
async function readBounded(handle: FileHandle, size: number, limit: number): Promise<Uint8Array> {
  const buffer = Buffer.alloc(Math.min(size, limit) + 1);
  let total = 0;
  while (total < buffer.length) {
    const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
    if (bytesRead === 0) break;
    total += bytesRead;
  }
  return new Uint8Array(buffer.buffer, buffer.byteOffset, total);
}

export function createFileWorkspace(root: string): Workspace {
  if (typeof root !== "string" || root === "" || root.includes("\0")) {
    throw new TypeError("createFileWorkspace: root must be a non-empty path string.");
  }
  const configured = resolve(root);
  try {
    if (!statSync(configured).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new TypeError(`createFileWorkspace: the root is not an existing directory: ${root}`);
  }

  return {
    async read(ref, { maxBytes }) {
      if (typeof ref !== "string" || ref === "" || ref.includes("\0")) return undefined;
      if (isAbsolute(ref) || win32.isAbsolute(ref)) return undefined;
      let rootReal: string;
      let targetReal: string;
      try {
        if (!isInside(configured, resolve(configured, ref))) return undefined;
        rootReal = await realpath(configured);
        targetReal = await realpath(resolve(rootReal, ref));
      } catch {
        return undefined;
      }
      if (!isInside(rootReal, targetReal) || targetReal === rootReal) return undefined;

      // A FIFO or a device would block `open` or `read`: only a regular file is opened, and
      // without blocking in case it was swapped in between; `fstat` checks the opened file.
      const found = await stat(targetReal).catch(() => undefined);
      if (found?.isFile() !== true) return undefined;
      let handle: FileHandle | undefined;
      try {
        handle = await open(
          targetReal,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        const info = await handle.stat();
        if (!info.isFile()) return undefined;
        if (info.size > maxBytes) throw tooLarge();
        const bytes = await readBounded(handle, info.size, maxBytes);
        if (bytes.length > maxBytes) throw tooLarge();
        return bytes;
      } catch (error) {
        if (error instanceof ToolError) throw error;
        return undefined;
      } finally {
        await handle?.close().catch(() => undefined);
      }
    },

    async write(file) {
      const { name, bytes, overwrite } = file;
      if (
        typeof name !== "string" ||
        name === "" ||
        name.includes("\0") ||
        name.includes("/") ||
        name.includes("\\") ||
        name === "." ||
        name === ".."
      ) {
        throw new Error("The workspace was given an unsafe file name.");
      }
      const rootReal = await realpath(configured);
      const target = join(rootReal, name);
      const answer = { uri: pathToFileURL(target).href, file: name };

      if (overwrite) {
        const existing = await lstat(target).catch(() => undefined);
        if (existing?.isDirectory() === true) return undefined;
        const temporary = join(rootReal, `.${name}.${randomUUID()}.tmp`);
        let handle: FileHandle | undefined;
        try {
          handle = await open(temporary, "wx");
          await handle.writeFile(bytes);
          await handle.sync();
          await handle.close();
          handle = undefined;
          await rename(temporary, target);
        } catch (error) {
          await handle?.close().catch(() => undefined);
          await rm(temporary, { force: true }).catch(() => undefined);
          throw error;
        }
        return answer;
      }

      let handle: FileHandle | undefined;
      try {
        handle = await open(target, "wx");
      } catch (error) {
        if (!isCode(error, "EEXIST")) throw error;
        return (await sameBytes(target, bytes)) ? answer : undefined;
      }
      try {
        await handle.writeFile(bytes);
        await handle.close();
        handle = undefined;
      } catch (error) {
        await handle?.close().catch(() => undefined);
        await rm(target, { force: true }).catch(() => undefined);
        throw error;
      }
      return answer;
    },
  };
}

const tooLarge = () =>
  new ToolError("mcp/limit-exceeded", "The file is larger than the server allows.", {
    data: { limit: "maxFileBytes" },
  });

/** True if `path` is a regular file (not a link) with exactly these bytes. */
async function sameBytes(path: string, bytes: Uint8Array): Promise<boolean> {
  let handle: FileHandle | undefined;
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size !== bytes.length) return false;
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const existing = await readBounded(handle, bytes.length, bytes.length);
    return existing.length === bytes.length && Buffer.compare(existing, bytes) === 0;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
