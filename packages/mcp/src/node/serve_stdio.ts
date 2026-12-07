/**
 * stdio transport (14-mcp.md, "stdio"): one process, one caller, `transport` is `"stdio"`.
 * The SDK's `serveStdio` serves both protocol eras; every connection gets its own server
 * from `mcp.createServer`. Only protocol messages are written to standard output.
 */
import { serveStdio as serveSdkStdio } from "@modelcontextprotocol/server/stdio";
import type { LilideckMcp } from "../types.ts";

export function serveStdio(mcp: LilideckMcp): { close(): Promise<void> } {
  const handle = serveSdkStdio(() => mcp.createServer({ transport: "stdio" }));
  return { close: () => handle.close() };
}
