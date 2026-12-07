/**
 * Internal: the settings of the instance behind each handler made by `createHttpHandler`, so
 * that a bridge in front of a handler (`createNodeListener`) reports its own failures the way
 * the handler does. Not part of the public entry point.
 */
import type { ToolSettings } from "../tools/contract.ts";

const handlerSettings = new WeakMap<object, ToolSettings>();

export const rememberHandlerSettings = (handler: object, settings: ToolSettings): void =>
  void handlerSettings.set(handler, settings);

/** `undefined` for any object not made by `createHttpHandler`. */
export const settingsOfHandler = (handler: object): ToolSettings | undefined =>
  handlerSettings.get(handler);
