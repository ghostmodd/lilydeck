/**
 * Step 1 of the pipeline, also the only step of `tools/list` (14-mcp.md, "Конвейер
 * вызова"). `authenticate` is called on every request; without it the subject is
 * `{ id: "anonymous" }`. The server never turns token information into a subject itself.
 */
import type { AuthInfo } from "@modelcontextprotocol/server";
import { ToolError } from "../errors.ts";
import type { ToolSettings } from "../tools/contract.ts";
import type { AuthRequest, Principal } from "../types.ts";
import { checkPrincipal, headersOf } from "./callbacks.ts";

export const ANONYMOUS: Principal = Object.freeze({ id: "anonymous" });

/** What the transport knows about a request (`ctx.http` of the SDK). */
export interface TransportInfo {
  transport: string;
  http?: { authInfo?: AuthInfo; req?: { headers: Headers } } | undefined;
}

/** The subject of the request; `mcp/unauthenticated` when `authenticate` does not recognise it. */
export async function authenticate(
  settings: ToolSettings,
  info: TransportInfo,
): Promise<Principal> {
  if (settings.authenticate === undefined) return ANONYMOUS;
  const headers = headersOf(info.http?.req);
  const authInfo = info.http?.authInfo;
  const request: AuthRequest = Object.freeze({
    transport: info.transport,
    ...(authInfo === undefined ? {} : { authInfo }),
    ...(headers === undefined ? {} : { headers }),
  });
  const principal = checkPrincipal(await settings.authenticate(request));
  if (principal === undefined) {
    throw new ToolError("mcp/unauthenticated", "The caller is not authenticated.");
  }
  return principal;
}
