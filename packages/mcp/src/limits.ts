import { z } from "zod";
import type { McpLimits } from "./types.ts";

const MIB = 1024 * 1024;

/** Server limits (14-mcp.md, "Лимиты"). The core's own limits act independently. */
export const DEFAULT_MCP_LIMITS: Readonly<McpLimits> = Object.freeze({
  maxInlineBytes: 8 * MIB,
  maxFileBytes: 50 * MIB,
  maxResultChars: 40_000,
  maxDiagnostics: 100,
  maxAssetsPerDeck: 500,
});

/** A limit is a finite positive number, as in the core; Zod 4 numbers exclude NaN and ±∞. */
const LimitSchema = z.number().positive();

/** Strict `limits` option: known names only, each a finite positive number or `undefined`. */
export const McpLimitsSchema = z.strictObject({
  maxInlineBytes: LimitSchema.optional(),
  maxFileBytes: LimitSchema.optional(),
  maxResultChars: LimitSchema.optional(),
  maxDiagnostics: LimitSchema.optional(),
  maxAssetsPerDeck: LimitSchema.optional(),
} satisfies Record<keyof McpLimits, z.ZodType>);

/** Fills the gaps of a checked `limits` option with the defaults. */
export function withDefaultLimits(limits: z.output<typeof McpLimitsSchema> | undefined): McpLimits {
  const result: McpLimits = { ...DEFAULT_MCP_LIMITS };
  for (const [key, value] of Object.entries(limits ?? {})) {
    if (value !== undefined) result[key as keyof McpLimits] = value;
  }
  return Object.freeze(result);
}
