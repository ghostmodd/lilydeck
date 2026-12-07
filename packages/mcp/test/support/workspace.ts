/**
 * A test-only in-memory `Workspace` (14-mcp.md, "Рабочая область"). It follows the rules of
 * the file workspace where they matter to the tools: a reference is a file name; a file
 * larger than `maxBytes` is `mcp/limit-exceeded`; `write` without `overwrite` refuses an
 * existing file with other bytes (`undefined`) and accepts the same bytes again.
 *
 * `onRead` runs before every read (to cancel a request mid-call, for instance); `files`
 * and `writes` are open for inspection.
 */
import { ToolError } from "../../src/errors.ts";
import type { CallContext, Workspace, WorkspaceFile } from "../../src/types.ts";

export interface MemoryWorkspace extends Workspace {
  readonly files: Map<string, Uint8Array>;
  readonly writes: WorkspaceFile[];
}

const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

export function createMemoryWorkspace(
  initial: Record<string, Uint8Array> = {},
  onRead?: (ref: string, context: CallContext) => Promise<void>,
): MemoryWorkspace {
  const files = new Map(Object.entries(initial));
  const writes: WorkspaceFile[] = [];
  return {
    files,
    writes,
    async read(ref, options, context) {
      await onRead?.(ref, context);
      const bytes = files.get(ref);
      if (bytes === undefined) return undefined;
      if (bytes.length > options.maxBytes) {
        throw new ToolError("mcp/limit-exceeded", "The file is too large.", {
          data: { limit: "maxFileBytes" },
        });
      }
      return bytes.slice();
    },
    async write(file) {
      writes.push(file);
      const existing = files.get(file.name);
      if (existing !== undefined && !file.overwrite && !same(existing, file.bytes))
        return undefined;
      files.set(file.name, file.bytes.slice());
      return { uri: `memory:///${encodeURIComponent(file.name)}`, file: file.name };
    },
  };
}
