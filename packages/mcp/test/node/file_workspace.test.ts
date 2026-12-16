/**
 * 14-mcp.md, "Хранилища и рабочая область": the file workspace rejects `../x`, a sibling
 * directory with the same name prefix, an absolute path, a symlink pointing outside, a
 * directory and a file over the limit; `write` never touches an existing different file.
 */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToolError } from "../../src/errors.ts";
import { createFileWorkspace } from "../../src/node/file_workspace.ts";
import type { CallContext, Workspace, WorkspaceFile } from "../../src/types.ts";

const context: CallContext = {
  requestId: 1,
  transport: "test",
  signal: new AbortController().signal,
  principal: { id: "alice" },
};
const text = (value: string) => new TextEncoder().encode(value);
const read = (workspace: Workspace, ref: string, maxBytes = 1000) =>
  workspace.read(ref, { maxBytes }, context);
const file = (name: string, content: string, overwrite = false): WorkspaceFile => ({
  deckId: "d_aaaaaaaaaaaaaaaa",
  name,
  mimeType: "text/plain",
  bytes: text(content),
  overwrite,
});

let base: string;
let root: string;
let workspace: Workspace;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "lilydeck-workspace-"));
  root = join(base, "space");
  await mkdir(join(root, "sub"), { recursive: true });
  await mkdir(join(root, "dir"));
  await mkdir(join(base, "space2"));
  await writeFile(join(root, "inside.txt"), "inside");
  await writeFile(join(root, "sub", "deep.txt"), "deep");
  await writeFile(join(base, "space2", "x"), "sibling");
  await writeFile(join(base, "secret.txt"), "secret");
  workspace = createFileWorkspace(root);
});
afterEach(() => rm(base, { recursive: true, force: true }));

describe("createFileWorkspace read", () => {
  it("reads a regular file, also in a subdirectory and with a ./ prefix", async () => {
    expect(await read(workspace, "inside.txt")).toEqual(text("inside"));
    expect(await read(workspace, "sub/deep.txt")).toEqual(text("deep"));
    expect(await read(workspace, "./sub/../inside.txt")).toEqual(text("inside"));
    expect(await read(workspace, "sub/deep.txt")).toBeInstanceOf(Uint8Array);
  });

  it("reads an empty file", async () => {
    await writeFile(join(root, "empty"), "");
    expect(await read(workspace, "empty")).toEqual(new Uint8Array());
  });

  it("reads a file whose name starts with two dots", async () => {
    await writeFile(join(root, "..odd"), "odd");
    expect(await read(workspace, "..odd")).toEqual(text("odd"));
  });

  it("rejects a path that leaves the root", async () => {
    expect(await read(workspace, "../secret.txt")).toBeUndefined();
    expect(await read(workspace, "sub/../../secret.txt")).toBeUndefined();
    expect(await read(workspace, "..")).toBeUndefined();
  });

  it("rejects a sibling directory that shares the name prefix of the root", async () => {
    expect(await read(workspace, "../space2/x")).toBeUndefined();
  });

  it("rejects an absolute path, even one inside the root", async () => {
    expect(await read(workspace, join(root, "inside.txt"))).toBeUndefined();
    expect(await read(workspace, join(base, "secret.txt"))).toBeUndefined();
    expect(await read(workspace, "/etc/hosts")).toBeUndefined();
  });

  it("rejects an empty reference, a NUL and a non-string", async () => {
    expect(await read(workspace, "")).toBeUndefined();
    expect(await read(workspace, "inside.txt\0")).toBeUndefined();
    expect(await read(workspace, 5 as never)).toBeUndefined();
  });

  it("rejects the root, a directory and a missing file the same way", async () => {
    expect(await read(workspace, ".")).toBeUndefined();
    expect(await read(workspace, "dir")).toBeUndefined();
    expect(await read(workspace, "sub")).toBeUndefined();
    expect(await read(workspace, "missing.txt")).toBeUndefined();
    expect(await read(workspace, "missing/deep.txt")).toBeUndefined();
  });

  it("does not follow a symlink that points outside, to a file or a directory", async () => {
    await symlink(join(base, "secret.txt"), join(root, "link-file"));
    await symlink(join(base, "space2"), join(root, "link-dir"));
    await symlink("../secret.txt", join(root, "link-relative"));
    await symlink(join(base, "nowhere"), join(root, "link-dangling"));
    expect(await read(workspace, "link-file")).toBeUndefined();
    expect(await read(workspace, "link-dir/x")).toBeUndefined();
    expect(await read(workspace, "link-relative")).toBeUndefined();
    expect(await read(workspace, "link-dangling")).toBeUndefined();
  });

  it("follows a symlink that stays inside the root", async () => {
    await symlink(join(root, "inside.txt"), join(root, "alias.txt"));
    await symlink("sub", join(root, "alias-dir"));
    expect(await read(workspace, "alias.txt")).toEqual(text("inside"));
    expect(await read(workspace, "alias-dir/deep.txt")).toEqual(text("deep"));
  });

  it("works when the root itself is given through a symlink", async () => {
    const viaLink = join(base, "root-link");
    await symlink(root, viaLink);
    const linked = createFileWorkspace(viaLink);
    expect(await read(linked, "inside.txt")).toEqual(text("inside"));
    expect(await read(linked, "../secret.txt")).toBeUndefined();
  });

  it("refuses a file larger than the limit without returning bytes", async () => {
    await writeFile(join(root, "big.bin"), new Uint8Array(101));
    const error = await read(workspace, "big.bin", 100).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect(error).toMatchObject({ code: "mcp/limit-exceeded", data: { limit: "maxFileBytes" } });
    expect((await read(workspace, "big.bin", 101))?.length).toBe(101);
  });

  it.skipIf(process.platform === "win32")(
    "does not read or block on a named pipe inside the root",
    async () => {
      execFileSync("mkfifo", [join(root, "pipe")]);
      // Nobody ever writes to the pipe: an open or read that waits would hang here.
      const started = Date.now();
      const answer = await Promise.race([
        read(workspace, "pipe"),
        new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 2000).unref()),
      ]);
      expect(answer).toBeUndefined();
      expect(Date.now() - started).toBeLessThan(1000);
    },
  );

  it("answers undefined for a root that has disappeared", async () => {
    await rm(root, { recursive: true });
    expect(await read(workspace, "inside.txt")).toBeUndefined();
  });
});

describe("createFileWorkspace write", () => {
  it("writes into the root and answers with a file: URL and the name", async () => {
    const answer = await workspace.write(file("deck.pptx", "bytes"), context);
    expect(answer?.file).toBe("deck.pptx");
    expect(answer?.uri.startsWith("file:///")).toBe(true);
    expect(await readFile(fileURLToPath(answer?.uri as string), "utf8")).toBe("bytes");
    expect(await readFile(join(root, "deck.pptx"), "utf8")).toBe("bytes");
  });

  it("makes a written file readable by read with the returned file", async () => {
    const answer = await workspace.write(file("round trip.pptx", "round"), context);
    expect(await read(workspace, answer?.file as string)).toEqual(text("round"));
  });

  it("leaves an existing different file untouched and answers undefined", async () => {
    expect(await workspace.write(file("inside.txt", "other"), context)).toBeUndefined();
    expect(await readFile(join(root, "inside.txt"), "utf8")).toBe("inside");
    expect(await workspace.write(file("dir", "other"), context)).toBeUndefined();
  });

  it("accepts a repeated write of identical bytes, with and without overwrite", async () => {
    const first = await workspace.write(file("same.txt", "same"), context);
    const second = await workspace.write(file("same.txt", "same"), context);
    expect(second).toEqual(first);
    expect(await workspace.write(file("same.txt", "same", true), context)).toEqual(first);
  });

  it("replaces an existing file with overwrite and leaves no temporary file", async () => {
    const answer = await workspace.write(file("inside.txt", "replaced", true), context);
    expect(answer?.file).toBe("inside.txt");
    expect(await readFile(join(root, "inside.txt"), "utf8")).toBe("replaced");
    expect((await readdir(root)).filter((name) => name.includes("tmp"))).toEqual([]);
    expect(await workspace.write(file("fresh.txt", "new", true), context)).toBeDefined();
  });

  it("does not write through a symlink: neither the target nor the bytes outside change", async () => {
    await symlink(join(base, "secret.txt"), join(root, "link-file"));
    expect(await workspace.write(file("link-file", "secret"), context)).toBeUndefined();
    expect(await workspace.write(file("link-file", "hacked", true), context)).toBeDefined();
    expect(await readFile(join(base, "secret.txt"), "utf8")).toBe("secret");
    expect(await readFile(join(root, "link-file"), "utf8")).toBe("hacked");
  });

  it("does not overwrite a directory", async () => {
    expect(await workspace.write(file("dir", "x", true), context)).toBeUndefined();
  });

  it.each(["../escape.txt", "sub/deep.txt", "a\\b", "..", ".", "", "x\0y"])(
    "refuses the unsafe name %j with a plain error",
    async (name) => {
      const error = await workspace.write(file(name, "x"), context).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(ToolError);
      expect(await readdir(base)).toEqual(["secret.txt", "space", "space2"].sort());
    },
  );

  it("throws a plain error if the root has disappeared", async () => {
    await rm(root, { recursive: true });
    await expect(workspace.write(file("a.txt", "x"), context)).rejects.toThrow();
  });
});

describe("createFileWorkspace creation", () => {
  it("requires an existing directory", async () => {
    expect(() => createFileWorkspace(join(base, "missing"))).toThrow(TypeError);
    expect(() => createFileWorkspace(join(root, "inside.txt"))).toThrow(TypeError);
    expect(() => createFileWorkspace("")).toThrow(TypeError);
    expect(() => createFileWorkspace(undefined as never)).toThrow(TypeError);
  });
});
