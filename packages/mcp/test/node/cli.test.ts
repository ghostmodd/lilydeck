/**
 * 14-mcp.md, "Командная строка": an unknown flag and `--transport http` without
 * `--allow-anonymous` give exit code 2 and a message on standard error. `serveHttp` is
 * replaced by a recorder here (its own tests live elsewhere); the stdio path is covered by
 * the end-to-end test.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const served = vi.hoisted(() => ({
  calls: [] as { options: Record<string, unknown> }[],
  failWith: undefined as Error | undefined,
  closed: 0,
}));

vi.mock("../../src/node/serve_http.ts", async (original) => ({
  ...(await original<object>()),
  serveHttp: async (_mcp: unknown, options: Record<string, unknown>) => {
    if (served.failWith !== undefined) throw served.failWith;
    served.calls.push({ options });
    return { url: "http://127.0.0.1:4321/mcp", close: async () => void served.closed++ };
  },
}));

const { runCli } = await import("../../src/node/cli.ts");

let base: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "lilideck-cli-"));
  served.calls.length = 0;
  served.closed = 0;
  served.failWith = undefined;
});
afterEach(() => rm(base, { recursive: true, force: true }));

async function cli(argv: string[], signal?: AbortSignal) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    stdout: (text) => void out.push(text),
    stderr: (text) => void err.push(text),
    ...(signal === undefined ? {} : { signal }),
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

describe("runCli: invalid arguments", () => {
  it("answers an unknown flag with code 2 and a message on stderr", async () => {
    const result = await cli(["--bogus"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--bogus");
    expect(result.stdout).toBe("");
  });

  it("answers a positional argument, a flag without its value and a short unknown flag with 2", async () => {
    for (const argv of [
      ["extra"],
      ["--workspace"],
      ["-x"],
      ["--transport"],
      ["--allow-anonymous=yes"],
    ]) {
      const result = await cli(argv);
      expect(result.code, argv.join(" ")).toBe(2);
      expect(result.stderr).not.toBe("");
      expect(result.stdout).toBe("");
    }
  });

  it("requires --allow-anonymous for http", async () => {
    const result = await cli(["--transport", "http"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--allow-anonymous");
    expect(served.calls).toEqual([]);
  });

  it("answers an unknown transport with 2", async () => {
    const result = await cli(["--transport", "carrier-pigeon"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("carrier-pigeon");
  });

  it.each(["abc", "-1", "65536", "1.5", "", "0x10", "1e3", " 80", "999999"])(
    "answers the invalid port %j with 2",
    async (port) => {
      const result = await cli(["--transport", "http", "--allow-anonymous", "--port", port]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("--port");
      expect(served.calls).toEqual([]);
    },
  );

  it("rejects the options of http with stdio instead of ignoring them", async () => {
    for (const argv of [
      ["--port", "80"],
      ["--host", "0.0.0.0"],
      ["--allowed-host", "example.com"],
      ["--allow-anonymous"],
    ]) {
      const result = await cli(argv);
      expect(result.code, argv.join(" ")).toBe(2);
      expect(result.stderr).toContain("only valid with --transport http");
    }
  });

  it("rejects a workspace or data directory that does not exist or is a file", async () => {
    await writeFile(join(base, "file.txt"), "x");
    for (const argv of [
      ["--workspace", join(base, "missing")],
      ["--data", join(base, "missing")],
      ["--workspace", join(base, "file.txt")],
      ["--data", join(base, "file.txt")],
      ["--workspace", ""],
    ]) {
      const result = await cli(argv);
      expect(result.code, argv.join(" ")).toBe(2);
      expect(result.stderr).toContain(argv[0] as string);
      expect(result.stdout).toBe("");
    }
  });

  it("refuses --data and --workspace that are one directory or lie one in another", async () => {
    await mkdir(join(base, "space", "decks"), { recursive: true });
    await mkdir(join(base, "other"));
    await symlink(join(base, "space"), join(base, "alias"));
    for (const [workspace, data] of [
      [join(base, "space"), join(base, "space")],
      [join(base, "space"), join(base, "space", "decks")],
      [join(base, "space", "decks"), join(base, "space")],
      [join(base, "alias"), join(base, "space", "decks")],
      [join(base, "space"), `${join(base, "other")}/../space/.`],
    ] as const) {
      // Aborted: if the check were missing, the server would stop at once instead of hanging.
      const result = await cli(["--workspace", workspace, "--data", data], AbortSignal.abort());
      expect(result.code, `${workspace} ${data}`).toBe(2);
      expect(result.stderr).toMatch(/--data.*--workspace|--workspace.*--data/);
      expect(served.calls).toEqual([]);
    }
  });

  it("validates before it starts anything", async () => {
    const result = await cli([
      "--transport",
      "http",
      "--allow-anonymous",
      "--workspace",
      join(base, "missing"),
    ]);
    expect(result.code).toBe(2);
    expect(served.calls).toEqual([]);
  });
});

describe("runCli: --help and --version", () => {
  it("prints the usage to stdout and returns 0", async () => {
    for (const flag of ["--help", "-h"]) {
      const result = await cli([flag]);
      expect(result).toMatchObject({ code: 0, stderr: "" });
      expect(result.stdout).toContain("--transport");
      expect(result.stdout).toContain("--allow-anonymous");
    }
  });

  it("prints the version to stdout and returns 0", async () => {
    const result = await cli(["--version"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^\d+\.\d+\.\d+\S*\n$/);
    expect(result.stderr).toBe("");
  });
});

describe("runCli: http", () => {
  it("passes the options to serveHttp, logs the address to stderr and stops on abort", async () => {
    const workspace = join(base, "workspace");
    const data = join(base, "data");
    await mkdir(workspace);
    await mkdir(data);
    const controller = new AbortController();
    const running = cli(
      [
        "--transport",
        "http",
        "--allow-anonymous",
        "--host",
        "0.0.0.0",
        "--port",
        "0",
        "--allowed-host",
        "a.example",
        "--allowed-host",
        "b.example",
        "--workspace",
        workspace,
        "--data",
        data,
      ],
      controller.signal,
    );
    await vi.waitFor(() => expect(served.calls).toHaveLength(1));
    expect(served.calls[0]?.options).toEqual({
      allowAnonymous: true,
      host: "0.0.0.0",
      port: 0,
      allowedHosts: ["a.example", "b.example"],
    });
    controller.abort();
    const result = await running;
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("http://127.0.0.1:4321/mcp");
    expect(result.stderr).toMatch(
      /warning: .*0\.0\.0\.0.*reachable from the network without authentication/,
    );
    expect(result.stdout).toBe("");
    expect(served.closed).toBe(1);
  });

  it("does not warn about the network on a loopback host", async () => {
    for (const host of [[], ["--host", "127.0.0.1"], ["--host", "localhost"], ["--host", "::1"]]) {
      const controller = new AbortController();
      controller.abort();
      const result = await cli(
        ["--transport", "http", "--allow-anonymous", ...host],
        controller.signal,
      );
      expect(result.code, host.join(" ")).toBe(0);
      expect(result.stderr, host.join(" ")).not.toContain("reachable from the network");
    }
  });

  it("does not pass options that were not given, and says that file references are unavailable", async () => {
    const controller = new AbortController();
    const running = cli(["--transport", "http", "--allow-anonymous"], controller.signal);
    await vi.waitFor(() => expect(served.calls).toHaveLength(1));
    expect(served.calls[0]?.options).toEqual({ allowAnonymous: true });
    controller.abort();
    const result = await running;
    expect(result.stderr).toMatch(/no --workspace.*file references are unavailable/);
  });

  it("is silent about the workspace when one is given", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await cli(
      ["--transport", "http", "--allow-anonymous", "--workspace", base],
      controller.signal,
    );
    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("no --workspace");
  });

  it("answers a TypeError of serveHttp with 2 and another failure with 1", async () => {
    served.failWith = new TypeError("allowedHosts is required for this host");
    const refused = await cli(["--transport", "http", "--allow-anonymous", "--host", "0.0.0.0"]);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("allowedHosts is required");
    served.failWith = new Error("listen EADDRINUSE");
    const busy = await cli(["--transport", "http", "--allow-anonymous"]);
    expect(busy.code).toBe(1);
    expect(busy.stderr).toContain("EADDRINUSE");
  });
});
