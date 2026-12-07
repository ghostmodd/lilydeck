/**
 * Strict checking of `LilideckMcpOptions` (14-mcp.md, "Создание сервера"). As in the core
 * (10-diagnostics.md, "Правила"): options that are not an object are a `TypeError`; an
 * unknown key, a wrong type, an invalid template, a repeated template name, a template
 * that references assets, an unknown name in `defaultTemplate` or `disabledTools`, an
 * invalid limit — a `TypeError` listing every problem. Nothing else is done before.
 */
import type { AssetGateOptions } from "lilideck";
import { DEFAULT_IMPORT_LIMITS, type ImportLimits } from "lilideck/import";
import {
  defaultTemplate as coreDefaultTemplate,
  validateTemplate,
  type Template,
  type TextMeasurer,
} from "lilideck/semantic";
import { z } from "zod";
import packageJson from "../package.json" with { type: "json" };
import { McpLimitsSchema, withDefaultLimits } from "./limits.ts";
import { defaultPolicy } from "./stores/owner_policy.ts";
import { createMemoryDeckStore } from "./stores/memory_deck_store.ts";
import type { ToolSettings } from "./tools/contract.ts";
import { TOOL_NAMES, type ToolName } from "./tools/names.ts";
import type { Authenticate, Authorize, DeckStore, Hooks, Logger, Workspace } from "./types.ts";

/** Version reported to clients when the host gives none: the package version. */
export const PACKAGE_VERSION: string = packageJson.version;

const fn = () =>
  z.custom<(...args: never[]) => unknown>((value) => typeof value === "function", {
    message: "Expected a function.",
  });

const hostObject = <T>(what: string, methods: readonly string[]) =>
  z.custom<T>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      methods.every((m) => typeof (value as Record<string, unknown>)[m] === "function"),
    { message: `Expected ${what} with ${methods.join(", ")}.` },
  );

const isPlainObject = (value: object) =>
  [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null);

/** The host's `auth` or `hooks` object and the methods read from it, each exactly once. */
interface Captured {
  owner: object;
  methods: ReadonlyMap<string, (...args: never[]) => unknown>;
}

/**
 * `auth` and `hooks`: the host's object, kept by reference. A plain object may hold only
 * the known methods; a class instance is not checked for other keys, only its known
 * methods are read. Each known method is read once, here, and the value read is the one
 * checked and kept: a getter cannot answer the check and the call differently. Every
 * known method that is present must be a function.
 */
const callbacks = (methods: readonly string[]) =>
  z.unknown().transform((value, ctx): Captured => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      ctx.addIssue({ code: "custom", message: `Expected an object with ${methods.join(", ")}.` });
      return z.NEVER;
    }
    if (isPlainObject(value)) {
      for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== "string" || !methods.includes(key)) {
          ctx.addIssue({ code: "custom", path: [String(key)], message: "unknown option." });
        }
      }
    }
    const found = new Map<string, (...args: never[]) => unknown>();
    for (const method of methods) {
      const read: unknown = (value as Record<string, unknown>)[method];
      if (typeof read === "function") found.set(method, read as (...args: never[]) => unknown);
      else if (read !== undefined) {
        ctx.addIssue({ code: "custom", path: [method], message: "Expected a function." });
      }
    }
    return { owner: value, methods: found };
  });

/**
 * A captured method called as a method of the host's object (14-mcp.md, "Вызов обратных
 * вызовов"): `this` inside is that object, never a server object.
 */
function methodOf<F>(captured: Captured | undefined, name: string): F | undefined {
  const method = captured?.methods.get(name);
  if (captured === undefined || method === undefined) return undefined;
  const { owner } = captured;
  return ((...args: unknown[]) => Reflect.apply(method, owner, args) as unknown) as F;
}

const HOOK_NAMES = ["beforeTool", "afterTool", "onDeckChange", "onExport", "onError"] as const;

const positive = z.number().positive();

/** `AssetGateOptions` of the core, checked here so that a mistake fails at creation. */
const AssetGateSchema = z.strictObject({
  limits: z
    .strictObject({
      maxBytes: positive.optional(),
      maxPixels: positive.optional(),
      maxDimension: positive.optional(),
    })
    .optional(),
  processor: hostObject("an ImageProcessor", ["convert"]).optional(),
});

const ImportLimitsSchema = z.strictObject(
  Object.fromEntries(Object.keys(DEFAULT_IMPORT_LIMITS).map((key) => [key, positive.optional()])),
);

const OptionsSchema = z.strictObject({
  name: z.string().min(1).optional(),
  version: z.string().min(1).optional(),
  store: hostObject<DeckStore>("a DeckStore", [
    "create",
    "head",
    "get",
    "update",
    "delete",
    "list",
    "putAsset",
    "getAsset",
    "listAssets",
  ]).optional(),
  workspace: hostObject<Workspace>("a Workspace", ["read", "write"]).optional(),
  templates: z.array(z.unknown()).min(1).optional(),
  defaultTemplate: z.string().optional(),
  auth: callbacks(["authenticate", "authorize"]).optional(),
  hooks: callbacks(HOOK_NAMES).optional(),
  limits: McpLimitsSchema.optional(),
  disabledTools: z.array(z.enum(TOOL_NAMES)).optional(),
  assetGate: AssetGateSchema.optional(),
  importLimits: ImportLimitsSchema.optional(),
  measurer: hostObject("a TextMeasurer", ["width", "knows"]).optional(),
  assetUrl: fn().optional(),
  logger: hostObject<Logger>("a Logger", ["debug", "info", "warn", "error"]).optional(),
});

const pathOf = (path: readonly PropertyKey[]) => ["options", ...path.map(String)].join("/");

/** Asset references of a template: layout background pictures and picture decor. */
function referencesAssets(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(referencesAssets);
  if (typeof value !== "object" || value === null) return false;
  for (const [key, inner] of Object.entries(value)) {
    if ((key === "asset" || key === "image") && typeof inner === "string") return true;
    if (referencesAssets(inner)) return true;
  }
  return false;
}

function checkTemplates(raw: readonly unknown[], problems: string[]): Template[] {
  const templates: Template[] = [];
  const names = new Set<string>();
  raw.forEach((input, index) => {
    const at = `options/templates/${index}`;
    const valid = validateTemplate(input);
    if (!valid.ok) {
      for (const d of valid.diagnostics.filter((d) => d.severity === "error")) {
        problems.push(`${at}${d.path ?? ""}: ${d.message}`);
      }
      return;
    }
    const template = valid.value;
    if (names.has(template.name))
      problems.push(`${at}/name: repeats template name '${template.name}'.`);
    names.add(template.name);
    if (referencesAssets(template.layouts)) {
      problems.push(`${at}: the template references assets; the server has no bytes for them.`);
    }
    templates.push(structuredClone(template));
  });
  return templates;
}

/**
 * Without a host logger: `error` goes to `console.error` (the standard error stream, never
 * standard output), the other levels are silent.
 */
const consoleLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error(message, data) {
    console.error(message, data);
  },
};

/** Calls a logger without letting it break a call; a missing or broken `console` included. */
function safeLogger(logger: Logger): Logger {
  const call =
    (level: keyof Logger) =>
    (message: string, data?: Record<string, unknown>): void => {
      try {
        logger[level](message, data);
      } catch {
        // A broken logger has nowhere to report to.
      }
    };
  return { debug: call("debug"), info: call("info"), warn: call("warn"), error: call("error") };
}

/**
 * Checks the options and resolves the defaults into frozen `ToolSettings`. Throws
 * `TypeError` with every problem found.
 */
export function parseMcpOptions(options: unknown): ToolSettings {
  if (
    options !== undefined &&
    (typeof options !== "object" || options === null || Array.isArray(options))
  ) {
    const found = options === null ? "null" : Array.isArray(options) ? "an array" : typeof options;
    throw new TypeError(`createLilideckMcp: options must be an object or undefined, not ${found}.`);
  }
  const parsed = OptionsSchema.safeParse(options ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues.flatMap((issue) =>
      issue.code === "unrecognized_keys"
        ? issue.keys.map((key) => `${pathOf([...issue.path, key])}: unknown option.`)
        : [`${pathOf(issue.path)}: ${issue.message}`],
    );
    throw new TypeError(`createLilideckMcp: invalid options: ${problems.join("; ")}`);
  }
  const value = parsed.data;
  const disabledTools = new Set<ToolName>(value.disabledTools ?? []);
  const problems: string[] = [];
  const templates = checkTemplates(value.templates ?? [coreDefaultTemplate], problems);
  const defaultTemplate = value.defaultTemplate ?? templates[0]?.name ?? "";
  if (problems.length === 0 && !templates.some((t) => t.name === defaultTemplate)) {
    problems.push(`options/defaultTemplate: no template named '${defaultTemplate}'.`);
  }
  if (problems.length > 0) {
    throw new TypeError(`createLilideckMcp: invalid options: ${problems.join("; ")}`);
  }

  return Object.freeze({
    name: value.name ?? "lilideck",
    version: value.version ?? PACKAGE_VERSION,
    store: value.store ?? createMemoryDeckStore(),
    workspace: value.workspace,
    templates: new Map(templates.map((t) => [t.name, t])),
    defaultTemplate,
    limits: withDefaultLimits(value.limits),
    disabledTools,
    assetGate: value.assetGate as AssetGateOptions | undefined,
    importLimits: value.importLimits as Partial<ImportLimits> | undefined,
    measurer: value.measurer as TextMeasurer | undefined,
    assetUrl: value.assetUrl as ToolSettings["assetUrl"],
    authenticate: methodOf<Authenticate>(value.auth, "authenticate"),
    authorize:
      methodOf<Authorize>(value.auth, "authorize") ??
      defaultPolicy(!disabledTools.has("deck_list")),
    hooks: Object.freeze(
      Object.fromEntries(
        HOOK_NAMES.flatMap((name) => {
          const method = methodOf(value.hooks, name);
          return method === undefined ? [] : [[name, method]];
        }),
      ),
    ) as Hooks,
    logger: safeLogger(value.logger ?? consoleLogger),
  } satisfies ToolSettings);
}
