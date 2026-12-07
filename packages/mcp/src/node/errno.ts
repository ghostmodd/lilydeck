/** True when `error` is a Node system error with one of these `code`s (`ENOENT`, …). */
export const isCode = (error: unknown, ...codes: string[]): boolean =>
  typeof error === "object" &&
  error !== null &&
  codes.includes((error as { code?: string }).code ?? "");
