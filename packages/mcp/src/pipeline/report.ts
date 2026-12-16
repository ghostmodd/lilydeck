/**
 * Unexpected failures and observers (14-mcp.md, "Ответы и сбои обратных вызовов"):
 *
 * - an unexpected failure gets an `errorId`; `logger.error` and `onError` receive it with
 *   the exception, the agent receives only the `errorId`;
 * - an exception of an observer (`afterTool`, `onDeckChange`, `onExport`, `onError`) never
 *   affects the call: it goes to `logger.error`, and from the first three also to
 *   `onError`.
 */
import type { ToolSettings } from "../tools/contract.ts";
import type { ErrorEvent } from "../types.ts";

export const newErrorId = (): string => crypto.randomUUID();

/** Reports an unexpected failure to the logger and to `onError`; never throws. */
export async function reportError(
  settings: ToolSettings,
  event: ErrorEvent,
  message = "unexpected failure",
): Promise<void> {
  settings.logger.error(`lilydeck-mcp: ${message}`, {
    errorId: event.errorId,
    error: event.error,
    ...(event.tool === undefined ? {} : { tool: event.tool }),
  });
  const onError = settings.hooks.onError;
  if (onError === undefined) return;
  try {
    await onError(event);
  } catch (error) {
    settings.logger.error("lilydeck-mcp: onError failed", { errorId: newErrorId(), error });
  }
}

/** Runs an observer; its exception is reported (logger and `onError`) and swallowed. */
export async function observe(
  settings: ToolSettings,
  observer: "afterTool" | "onDeckChange" | "onExport",
  context: Omit<ErrorEvent, "errorId" | "error">,
  run: () => unknown,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    await reportError(settings, { ...context, errorId: newErrorId(), error }, `${observer} failed`);
  }
}
