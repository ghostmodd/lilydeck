/**
 * Answers of host callbacks (14-mcp.md, "Ответы и сбои обратных вызовов"). An answer is
 * input from host code and is checked as strictly as input from the agent; an answer the
 * server does not understand is never read as a permission. A violation throws
 * `CallbackContractError`, which the pipeline reports as `mcp/internal`.
 */
import { z } from "zod";
import type { Principal } from "../types.ts";
import { deepFreeze } from "./arguments.ts";

export class CallbackContractError extends Error {
  constructor(callback: string, problem: string) {
    super(`${callback}: ${problem}`);
    this.name = "CallbackContractError";
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

const PrincipalSchema = z.strictObject({
  id: z.string().min(1).max(200),
  scopes: z.array(z.string()).optional(),
  claims: z.custom<Record<string, unknown>>(isPlainObject).optional(),
});

/** A deep-frozen copy of `claims`; a value that cannot be copied breaks the contract. */
function copyClaims(claims: Record<string, unknown>): Readonly<Record<string, unknown>> {
  try {
    return deepFreeze(structuredClone(claims));
  } catch {
    throw new CallbackContractError("authenticate", "the claims cannot be copied.");
  }
}

/**
 * `authenticate`: `null`, `undefined` or a `Principal` without extra keys. Returns a deeply
 * frozen copy, nested `claims` included, or `undefined` for "not recognised".
 */
export function checkPrincipal(answer: unknown): Principal | undefined {
  if (answer === null || answer === undefined) return undefined;
  const parsed = PrincipalSchema.safeParse(answer);
  if (!parsed.success)
    throw new CallbackContractError("authenticate", "the answer is not a Principal.");
  const { id, scopes, claims } = parsed.data;
  return Object.freeze({
    id,
    ...(scopes === undefined ? {} : { scopes: Object.freeze([...scopes]) }),
    ...(claims === undefined ? {} : { claims: copyClaims(claims) }),
  });
}

const AuthorizeObjectSchema = z.strictObject({
  allow: z.boolean(),
  reason: z.string().optional(),
});

/**
 * `authorize`: `true`, `false` or `{ allow: boolean; reason?: string }` without extra keys.
 * Only `true` and `{ allow: true }` allow.
 */
export function checkDecision(answer: unknown): { allow: boolean; reason?: string } {
  if (answer === true || answer === false) return { allow: answer };
  const parsed = AuthorizeObjectSchema.safeParse(answer);
  if (!parsed.success)
    throw new CallbackContractError("authorize", "the answer is not a decision.");
  const { allow, reason } = parsed.data;
  return reason === undefined ? { allow } : { allow, reason };
}

const BeforeToolSchema = z.strictObject({
  args: z.custom<Record<string, unknown>>(isPlainObject).optional(),
  deny: z.string().optional(),
});

/**
 * `beforeTool`: `undefined` or an object with the keys `args` and `deny`. A string in
 * `deny`, the empty one included, denies the call and wins over `args`.
 */
export function checkBeforeTool(
  answer: unknown,
): { deny: string } | { args: Record<string, unknown> } | undefined {
  if (answer === undefined) return undefined;
  const parsed = BeforeToolSchema.safeParse(answer);
  if (!parsed.success)
    throw new CallbackContractError("beforeTool", "the answer is not understood.");
  const { args, deny } = parsed.data;
  if (deny !== undefined) return { deny };
  return args === undefined ? undefined : { args };
}

/** Request headers for `AuthRequest.headers`: names in lower case. */
export function headersOf(
  request: { headers: Headers } | undefined,
): Record<string, string> | undefined {
  if (request === undefined) return undefined;
  const headers: Record<string, string> = Object.create(null);
  request.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  return Object.freeze(headers);
}
