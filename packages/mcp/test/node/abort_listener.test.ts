/**
 * 14-mcp.md, "Конвейер вызова" (the derived signal) and "Критерии приёмки": an `abort`
 * listener the host leaves on `context.signal` does not keep the call's memory alive after
 * a cancel without a reason. Real garbage collection, in a child process run with
 * `--expose-gc` (`abort_listener_child.ts`).
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

describe("a host abort listener on context.signal", () => {
  it("does not keep its payload alive after a cancel without a reason", async () => {
    const child = fileURLToPath(new URL("./abort_listener_child.ts", import.meta.url));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--expose-gc", "--disable-warning=ExperimentalWarning", child],
      { timeout: 15_000 },
    );
    const report = JSON.parse(stdout) as { calls: number; fired: number; collected: number };
    expect(report.fired).toBe(report.calls);
    expect(report.collected).toBe(report.calls);
  });
});
