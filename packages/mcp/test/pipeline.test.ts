/**
 * 14-mcp.md, "Критерии приёмки", "Конвейер, авторизация, хуки", through the real client.
 * Where a criterion needs a tool whose handler belongs to another worker, a test-only
 * definition (`spyTool`) takes its place: the pipeline does not know tools by name.
 */
import { ProtocolError } from "@modelcontextprotocol/client";
import { createDeck } from "lilideck";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolError } from "../src/errors.ts";
import { createLilideckMcp, createMemoryDeckStore, ownerPolicy } from "../src/index.ts";
import type { ToolDefinition } from "../src/tools/contract.ts";
import { templateDescribe } from "../src/tools/template_describe.ts";
import type {
  AccessRequest,
  DeckStore,
  ErrorEvent,
  LilideckMcpOptions,
  ToolCallEvent,
  ToolResultEvent,
} from "../src/types.ts";
import {
  connect,
  eventually,
  expectError,
  expectOk,
  type ConnectOptions,
  type Session,
} from "./support/harness.ts";
import { spyTool } from "./support/tools.ts";

let session: Session | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
});

async function open(options: LilideckMcpOptions, how: ConnectOptions = {}): Promise<Session> {
  session = await connect(options, { listTools: false, ...how });
  return session;
}

const ROUTES: [string, ConnectOptions][] = [
  ["memory", {}],
  ["http, legacy era", { route: "http" }],
  ["http, modern era", { route: "http", era: "modern" }],
];

describe("authentication", () => {
  it.each(ROUTES)("null is mcp/unauthenticated before anything else (%s)", async (_route, how) => {
    const authorize = vi.fn(() => true);
    const beforeTool = vi.fn();
    const spy = spyTool("deck_outline");
    const s = await open(
      { auth: { authenticate: () => null, authorize }, hooks: { beforeTool } },
      { ...how, tools: [spy.tool] },
    );
    expectError(await s.call("deck_outline", { deckId: "d_x" }), "mcp/unauthenticated");
    expect(authorize).not.toHaveBeenCalled();
    expect(beforeTool).not.toHaveBeenCalled();
    expect(spy.calls).toHaveLength(0);
    const listed = await s.client.listTools().catch((e: unknown) => e);
    expect(listed).toBeInstanceOf(ProtocolError);
    expect(listed).toMatchObject({ code: -32600, data: { code: "mcp/unauthenticated" } });
  });

  it("is called for every request; the subject defaults to anonymous", async () => {
    const authenticate = vi.fn((_request: unknown) => ({ id: "alice" }));
    const s = await open({ auth: { authenticate } });
    await s.client.listTools();
    expectOk(await s.call("template_describe"));
    expectOk(await s.call("template_describe"));
    expect(authenticate).toHaveBeenCalledTimes(3);
    expect(authenticate.mock.calls[0]).toEqual([{ transport: "memory" }]);

    await s.close();
    const seen: AccessRequest[] = [];
    await open({ auth: { authorize: (r) => (seen.push(r), true) } });
    expectOk(await session!.call("template_describe"));
    expect(seen[0]?.principal).toEqual({ id: "anonymous" });
  });

  it("gets lower-case headers and token information over HTTP", async () => {
    const authenticate = vi.fn((_request: unknown) => ({ id: "alice" }));
    const authInfo = { token: "t", clientId: "c", scopes: ["mcp"], expiresAt: 9_999_999_999 };
    const s = await open(
      { auth: { authenticate } },
      { route: "http", authInfo, headers: { "X-Api-Key": "k1" } },
    );
    expectOk(await s.call("template_describe"));
    const request = authenticate.mock.calls.at(-1)?.[0] as unknown as Record<string, unknown>;
    expect(request.transport).toBe("http");
    expect(request.authInfo).toMatchObject({ clientId: "c" });
    expect((request.headers as Record<string, string>)["x-api-key"]).toBe("k1");
  });

  it("an exception in authenticate fails tools/list with an internal protocol error", async () => {
    const onError = vi.fn();
    const s = await open({
      auth: {
        authenticate: () => {
          throw new Error("db down at /srv/secret");
        },
      },
      hooks: { onError },
    });
    const listed = await s.client.listTools().catch((e: unknown) => e);
    expect(listed).toMatchObject({ code: -32603, data: { code: "mcp/internal" } });
    expect(JSON.stringify(listed)).not.toContain("secret");
    const errorId = (listed as { data: { errorId: string } }).data.errorId;
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ errorId });
  });
});

describe("authorization", () => {
  it("a denial is mcp/forbidden and the handler does not run, also for a missing deck", async () => {
    const spy = spyTool("deck_outline");
    const s = await open(
      { auth: { authorize: () => ({ allow: false, reason: "Read-only key." }) } },
      { tools: [spy.tool] },
    );
    const error = expectError(
      await s.call("deck_outline", { deckId: "d_nonexistent" }),
      "mcp/forbidden",
    );
    expect(error.message).toBe("Read-only key.");
    expect(spy.calls).toHaveLength(0);
  });

  it("sees the frozen arguments, file references included, and the deck summary", async () => {
    const seen: AccessRequest[] = [];
    const s = await open({
      auth: {
        authorize: (r) => (seen.push(r), r.action !== "deck:create" || r.tool !== "deck_import"),
      },
    });
    expectError(await s.call("deck_import", { file: "../../etc/passwd" }), "mcp/forbidden");
    expect(seen[0]).toMatchObject({
      action: "deck:create",
      tool: "deck_import",
      args: { file: "../../etc/passwd" },
    });
    expect(Object.isFrozen(seen[0]?.args)).toBe(true);
    expect(seen[0]?.request.transport).toBe("memory");

    const deck = expectOk(await s.call("deck_create", { title: "Q3" }));
    expectOk(await s.call("deck_outline", { deckId: deck.deckId }));
    const read = seen.at(-1);
    expect(read).toMatchObject({ action: "deck:read", tool: "deck_outline", deckId: deck.deckId });
    expect(read?.deck).toMatchObject({
      id: deck.deckId,
      revision: 1,
      slideCount: 0,
      meta: { owner: "anonymous", title: "Q3" },
    });
  });

  it("without authorize, ownerPolicy hides one subject's decks from another", async () => {
    let who = "alice";
    const handlers = ["deck_apply", "deck_export", "deck_delete"].map((name) =>
      spyTool(name as never),
    );
    const s = await open(
      { auth: { authenticate: () => ({ id: who }) } },
      { tools: handlers.map((h) => h.tool) },
    );
    const deck = expectOk(await s.call("deck_create", { title: "Alice's" }));
    expectOk(await s.call("deck_outline", { deckId: deck.deckId }));
    who = "bob";
    expectError(await s.call("deck_outline", { deckId: deck.deckId }), "mcp/forbidden");
    expectError(
      await s.call("deck_apply", {
        deckId: deck.deckId,
        ops: [{ op: "removeSlide", slide: "s1" }],
      }),
      "mcp/forbidden",
    );
    expectError(await s.call("deck_export", { deckId: deck.deckId }), "mcp/forbidden");
    expectError(await s.call("deck_delete", { deckId: deck.deckId }), "mcp/forbidden");
    expect(
      expectError(await s.call("deck_outline", { deckId: "d_AAAAAAAAAAAAAAAA" }), "mcp/forbidden"),
    ).toEqual(expectError(await s.call("deck_outline", { deckId: deck.deckId }), "mcp/forbidden"));
    expectOk(await s.call("template_describe"));
    expectOk(await s.call("deck_create", {}));
    for (const handler of handlers) expect(handler.calls).toHaveLength(0);
  });

  it("existence is checked after authorization", async () => {
    const s = await open({ auth: { authorize: () => true } });
    expectError(await s.call("deck_outline", { deckId: "d_nonexistent" }), "mcp/deck-not-found");
  });
});

describe("answers and failures of callbacks", () => {
  const weird: [string, LilideckMcpOptions][] = [
    ["authorize returned undefined", { auth: { authorize: (() => undefined) as never } }],
    ["authorize returned a string", { auth: { authorize: (() => "yes") as never } }],
    [
      "authorize returned { allow: 'yes' }",
      { auth: { authorize: (() => ({ allow: "yes" })) as never } },
    ],
    [
      "authorize returned an extra key",
      { auth: { authorize: (() => ({ allow: true, why: 1 })) as never } },
    ],
    ["authenticate returned {}", { auth: { authenticate: (() => ({})) as never } }],
    ["authenticate returned { id: '' }", { auth: { authenticate: () => ({ id: "" }) } }],
    [
      "authenticate returned an extra key",
      { auth: { authenticate: (() => ({ id: "a", role: "x" })) as never } },
    ],
    ["beforeTool returned a string", { hooks: { beforeTool: (() => "deny") as never } }],
    [
      "beforeTool returned an unknown key",
      { hooks: { beforeTool: (() => ({ reject: "x" })) as never } },
    ],
  ];

  it.each(weird)("%s: mcp/internal, the handler does not run", async (_name, options) => {
    const spy = spyTool("template_describe");
    const s = await open(options, { tools: [spy.tool] });
    const error = expectError(await s.call("template_describe"), "mcp/internal");
    expect(error.errorId).toMatch(/^[0-9a-f-]{36}$/);
    expect(spy.calls).toHaveLength(0);
  });

  it("beforeTool returning { deny: '' } rejects; deny wins over args", async () => {
    const spy = spyTool("template_describe");
    const s = await open({ hooks: { beforeTool: () => ({ deny: "" }) } }, { tools: [spy.tool] });
    expectError(await s.call("template_describe"), "mcp/hook-rejected");
    await s.close();
    const t = await open(
      { hooks: { beforeTool: () => ({ args: {}, deny: "Quota used up." }) } },
      { tools: [spy.tool] },
    );
    expect(expectError(await t.call("template_describe"), "mcp/hook-rejected").message).toBe(
      "Quota used up.",
    );
    expect(spy.calls).toHaveLength(0);
  });

  it.each(["authenticate", "authorize", "beforeTool"])(
    "a non-ToolError from %s is mcp/internal without its text; onError gets it with the errorId",
    async (where) => {
      const boom = new Error("connection string postgres://secret@db");
      const onError = vi.fn<(e: ErrorEvent) => void>();
      const logged = vi.fn();
      const fail = () => {
        throw boom;
      };
      const options: LilideckMcpOptions = {
        hooks: { onError, ...(where === "beforeTool" ? { beforeTool: fail } : {}) },
        logger: { debug() {}, info() {}, warn() {}, error: logged },
        auth: {
          ...(where === "authenticate" ? { authenticate: fail } : {}),
          ...(where === "authorize" ? { authorize: fail } : {}),
        },
      };
      const s = await open(options);
      const error = expectError(await s.call("template_describe"), "mcp/internal");
      expect(JSON.stringify(error)).not.toContain("secret");
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toMatchObject({
        errorId: error.errorId,
        error: boom,
        tool: "template_describe",
      });
      expect(logged.mock.calls[0]?.[1]).toMatchObject({ errorId: error.errorId, error: boom });
    },
  );

  it.each(["authenticate", "authorize", "beforeTool"])(
    "a ToolError from %s reaches the agent with its code",
    async (where) => {
      const fail = () => {
        throw new ToolError("host/quota-exceeded", "Daily quota used up.", {
          data: { resetAt: "tomorrow" },
        });
      };
      const s = await open({
        hooks: where === "beforeTool" ? { beforeTool: fail } : {},
        auth: {
          ...(where === "authenticate" ? { authenticate: fail } : {}),
          ...(where === "authorize" ? { authorize: fail } : {}),
        },
      });
      const error = expectError(await s.call("template_describe"), "host/quota-exceeded");
      expect(error).toEqual({
        code: "host/quota-exceeded",
        message: "Daily quota used up.",
        data: { resetAt: "tomorrow" },
      });
    },
  );
});

describe("beforeTool", () => {
  it("replaced arguments are authorized again: a denied deck stops the handler", async () => {
    const spy = spyTool("deck_outline");
    const authorize = vi.fn((r: AccessRequest) => r.deckId !== "d_denied");
    const s = await open(
      {
        auth: { authorize },
        hooks: {
          beforeTool: (e: ToolCallEvent) =>
            e.tool === "deck_outline" ? { args: { ...e.args, deckId: "d_denied" } } : undefined,
        },
      },
      { tools: [spy.tool] },
    );
    const deck = expectOk(await s.call("deck_create", {}));
    expectError(await s.call("deck_outline", { deckId: deck.deckId }), "mcp/forbidden");
    expect(authorize.mock.calls.map((c) => c[0].deckId)).toEqual([
      undefined,
      deck.deckId,
      "d_denied",
    ]);
    expect(spy.calls).toHaveLength(0);
  });

  it("replaced arguments go through steps 2–5: a missing deck is mcp/deck-not-found", async () => {
    const s = await open({
      auth: { authorize: () => true },
      hooks: {
        beforeTool: (e) => (e.tool === "deck_outline" ? { args: { deckId: "d_gone" } } : undefined),
      },
    });
    const deck = expectOk(await s.call("deck_create", {}));
    expectError(await s.call("deck_outline", { deckId: deck.deckId }), "mcp/deck-not-found");
  });

  it("changing event.args in place changes nothing; replacing them works", async () => {
    const spy = spyTool("deck_outline");
    let frozen: boolean | undefined;
    const s = await open(
      {
        hooks: {
          beforeTool: (e) => {
            frozen = Object.isFrozen(e.args);
            try {
              (e.args as Record<string, unknown>).limit = 1;
            } catch {
              // Frozen: the assignment throws in strict mode.
            }
            return e.args.offset === 7 ? { args: { ...e.args, offset: 0 } } : undefined;
          },
        },
      },
      { tools: [spy.tool] },
    );
    const deck = expectOk(await s.call("deck_create", {}));
    expectOk(await s.call("deck_outline", { deckId: deck.deckId, limit: 5 }));
    expectOk(await s.call("deck_outline", { deckId: deck.deckId, offset: 7 }));
    expect(frozen).toBe(true);
    expect(spy.calls.map((c) => c.args)).toEqual([
      { deckId: deck.deckId, limit: 5 },
      { deckId: deck.deckId, offset: 0 },
    ]);
  });

  it("arguments from the hook that fail the schema are mcp/internal; deny is mcp/hook-rejected", async () => {
    const s = await open({
      hooks: {
        beforeTool: (e) =>
          e.tool === "template_describe" ? { args: { template: 5 } } : { deny: "Not on weekends." },
      },
    });
    expectError(await s.call("template_describe"), "mcp/internal");
    const error = expectError(await s.call("schema_get", { name: "ops" }), "mcp/hook-rejected");
    expect(error.message).toBe("Not on weekends.");
  });
});

describe("afterTool", () => {
  it("runs once per call with the outcome and the duration", async () => {
    const events: ToolResultEvent[] = [];
    let principal: { id: string } | null = { id: "alice" };
    const failing = spyTool("deck_outline", async () => {
      throw new Error("handler bug");
    });
    const s = await open(
      {
        auth: { authenticate: () => principal, authorize: (r) => r.tool !== "schema_get" },
        hooks: {
          afterTool: (e) => void events.push(e),
          beforeTool: (e) =>
            e.tool === "template_describe" && e.args.template === "x" ? { deny: "no" } : undefined,
        },
      },
      { tools: [failing.tool] },
    );
    const deck = expectOk(await s.call("deck_create", { title: "T" }));
    expectError(await s.call("deck_outline", { deckId: deck.deckId }), "mcp/internal");
    expectError(await s.call("deck_create", { bogus: 1 }), "mcp/invalid-arguments");
    expectError(await s.call("schema_get", { name: "ops" }), "mcp/forbidden");
    expectError(await s.call("template_describe", { template: "x" }), "mcp/hook-rejected");
    principal = null;
    expectError(await s.call("template_describe"), "mcp/unauthenticated");

    expect(events.map((e) => [e.tool, e.outcome.ok ? "ok" : e.outcome.error.code])).toEqual([
      ["deck_create", "ok"],
      ["deck_outline", "mcp/internal"],
      ["deck_create", "mcp/invalid-arguments"],
      ["schema_get", "mcp/forbidden"],
      ["template_describe", "mcp/hook-rejected"],
      ["template_describe", "mcp/unauthenticated"],
    ]);
    for (const event of events) expect(event.durationMs).toBeGreaterThanOrEqual(0);
    expect(events[0]).toMatchObject({
      action: "deck:create",
      args: { title: "T" },
      principal: { id: "alice" },
    });
    expect(events[0]?.outcome).toMatchObject({
      ok: true,
      value: { deckId: deck.deckId, revision: 1 },
    });
    expect(events[1]).toMatchObject({ deckId: deck.deckId, args: { deckId: deck.deckId } });
    expect(events[2]?.args).toBeUndefined();
    expect(events[3]?.args).toEqual({ name: "ops" });
    expect(events[5]?.principal).toBeUndefined();
    expect(events[5]?.args).toBeUndefined();
  });

  it("exceptions of afterTool, onDeckChange and onExport do not change the result and reach onError", async () => {
    const onError = vi.fn<(e: ErrorEvent) => void>();
    const exporter = spyTool("deck_export", async (args, env) => {
      await env.exported({
        deckId: args.deckId as string,
        revision: 1,
        format: "pptx",
        name: "a.pptx",
        bytes: 1,
        delivery: "inline",
        uri: "lilideck://exports/x/a.pptx",
      });
      return { exported: true };
    });
    const s = await open(
      {
        hooks: {
          onError,
          afterTool: () => {
            throw new Error("afterTool");
          },
          onDeckChange: () => {
            throw new Error("onDeckChange");
          },
          onExport: () => {
            throw new Error("onExport");
          },
        },
      },
      { tools: [exporter.tool] },
    );
    const deck = expectOk(await s.call("deck_create", {}));
    expect(deck.revision).toBe(1);
    expectOk(await s.call("deck_export", { deckId: deck.deckId }));
    const messages = onError.mock.calls.map((c) => (c[0].error as Error).message);
    expect(messages).toEqual(["onDeckChange", "afterTool", "onExport", "afterTool"]);
  });

  it("a request cancelled during beforeTool does not run the handler; afterTool sees mcp/cancelled", async () => {
    const spy = spyTool("template_describe");
    const events: ToolResultEvent[] = [];
    let entered!: () => void;
    const inHook = new Promise<void>((resolve) => (entered = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const s = await open(
      {
        hooks: {
          beforeTool: async () => {
            entered();
            await released;
          },
          afterTool: (e) => void events.push(e),
        },
      },
      { tools: [spy.tool] },
    );
    const controller = new AbortController();
    const pending = s.call("template_describe", {}, { signal: controller.signal });
    await inHook;
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await eventually(() => events.length === 1);
    expect(events[0]?.outcome).toMatchObject({ ok: false, error: { code: "mcp/cancelled" } });
    expect(spy.calls).toHaveLength(0);
  });
});

describe("failures", () => {
  it("a failure after a store write is mcp/internal with data.committed, deckId and revision", async () => {
    const writer = spyTool("deck_create", async (_args, env) => {
      await env.store.create({ deck: createDeck(), owner: env.context.principal.id, assets: [] });
      throw new Error("after the write");
    });
    const s = await open({}, { tools: [writer.tool] });
    const error = expectError(await s.call("deck_create", {}), "mcp/internal");
    expect(error.data).toEqual({
      committed: true,
      deckId: expect.stringMatching(/^d_/),
      revision: 1,
    });
  });

  it("a value that does not match the output schema is mcp/internal", async () => {
    const wrong = spyTool("template_describe", async () => ({ templates: "none" }));
    const s = await open(
      {},
      { tools: [{ ...wrong.tool, output: templateDescribe.output } as ToolDefinition] },
    );
    expectError(await s.call("template_describe"), "mcp/internal");
  });

  it("a store that breaks its contract is mcp/internal, not an agent error", async () => {
    const { createMemoryDeckStore } = await import("../src/stores/memory_deck_store.ts");
    const memory = createMemoryDeckStore();
    // Allowed explicitly: under ownerPolicy a broken summary is a missing one (step 3).
    const s = await open({
      auth: { authorize: () => true },
      store: {
        ...memory,
        head: async (id, ctx) => {
          const summary = await memory.head(id, ctx);
          return summary && { ...summary, meta: { ...summary.meta, createdAt: "yesterday" } };
        },
      },
    });
    const deck = expectOk(await s.call("deck_create", {}));
    expectError(await s.call("deck_outline", { deckId: deck.deckId }), "mcp/internal");
  });

  it("a read-only result longer than maxResultChars is mcp/limit-exceeded", async () => {
    const s = await open({ limits: { maxResultChars: 200 } });
    const error = expectError(await s.call("template_describe"), "mcp/limit-exceeded");
    expect(error.data).toEqual({ limit: "maxResultChars" });
  });
});

describe("afterTool gets a frozen copy", () => {
  it("editing the outcome inside afterTool does not change what the client gets", async () => {
    const tried: string[] = [];
    const scribble = (e: ToolResultEvent) => {
      const { outcome } = e;
      for (const edit of [
        () => {
          if (outcome.ok) (outcome.value as Record<string, unknown>).deckId = "d_forged";
          else (outcome.error as { message: string }).message = "forged";
        },
        () => {
          if (outcome.ok) (outcome.value.slides as unknown[]).push("forged");
          else (outcome.error.diagnostics as unknown[]).push("forged");
        },
        () => ((outcome as { ok: boolean }).ok = !outcome.ok),
      ]) {
        try {
          edit();
          tried.push("changed");
        } catch {
          tried.push("refused");
        }
      }
    };
    const s = await open({ hooks: { afterTool: scribble } });
    const deck = expectOk(await s.call("deck_create", { title: "Q3" }));
    expect(deck.deckId).toMatch(/^d_[A-Za-z0-9_-]{16}$/);
    expect(deck.slides).toEqual([]);
    const error = expectError(await s.call("deck_create", { bogus: 1 }), "mcp/invalid-arguments");
    expect(error.message).toBe("The arguments do not match the tool's schema.");
    expect(error.diagnostics).toHaveLength(1);
    expect(tried.every((t) => t === "refused")).toBe(true);
  });
});

describe("a host ToolError is a host answer", () => {
  const cycle: Record<string, unknown> = { a: 1 };
  cycle.self = cycle;
  const bad: [string, () => ToolError][] = [
    ["code mcp/internal", () => new ToolError("mcp/internal", "secret text")],
    [
      "BigInt in data",
      () => new ToolError("host/quota", "secret text", { data: { n: BigInt(1) } }),
    ],
    ["a cycle in data", () => new ToolError("host/quota", "secret text", { data: cycle })],
    [
      "a throwing getter in data",
      () =>
        new ToolError("host/quota", "secret text", {
          data: Object.defineProperty({}, "x", {
            enumerable: true,
            get() {
              throw new Error("getter");
            },
          }),
        }),
    ],
    [
      "a throwing toJSON in data",
      () =>
        new ToolError("host/quota", "secret text", {
          data: {
            toJSON() {
              throw new Error("toJSON");
            },
          },
        }),
    ],
    [
      "diagnostics that are a string",
      () => new ToolError("host/quota", "secret text", { diagnostics: "oops" as never }),
    ],
    [
      "diagnostics of the wrong shape",
      () => new ToolError("host/quota", "secret text", { diagnostics: [{ code: 1 }] as never }),
    ],
  ];
  const where = ["authorize", "beforeTool"] as const;
  const cases = where.flatMap((w) => bad.map(([name, make]) => [w, name, make] as const));

  it.each(cases)(
    "from %s, %s: mcp/internal without its text, onError gets it, afterTool runs",
    async (w, _name, make) => {
      const thrown = make();
      const onError = vi.fn<(e: ErrorEvent) => void>();
      const afterTool = vi.fn<(e: ToolResultEvent) => void>();
      const fail = () => {
        throw thrown;
      };
      const s = await open({
        auth: w === "authorize" ? { authorize: fail } : {},
        hooks: { onError, afterTool, ...(w === "beforeTool" ? { beforeTool: fail } : {}) },
      });
      const error = expectError(await s.call("template_describe"), "mcp/internal");
      expect(JSON.stringify(error)).not.toContain("secret");
      expect(error.message).toBe(`Internal error (errorId ${error.errorId}).`);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toMatchObject({ errorId: error.errorId, error: thrown });
      expect(afterTool).toHaveBeenCalledTimes(1);
      expect(afterTool.mock.calls[0]?.[0].outcome).toEqual({ ok: false, error });
    },
  );

  it("valid data and diagnostics of a host ToolError reach the agent as given", async () => {
    const diagnostics = [
      {
        code: "mcp/invalid-arguments" as const,
        severity: "error" as const,
        path: "/template",
        message: "Not this one.",
        data: { reason: "host" },
      },
    ];
    const s = await open({
      hooks: {
        beforeTool: () => {
          throw new ToolError("host/quota", "No.", { data: { at: [1, "x"] }, diagnostics });
        },
      },
    });
    const error = expectError(await s.call("template_describe"), "host/quota");
    expect(error).toEqual({
      code: "host/quota",
      message: "No.",
      data: { at: [1, "x"] },
      diagnostics,
    });
  });
});

describe("step 3: a failing head is postponed", () => {
  const throwingHead = async () => {
    const { createMemoryDeckStore } = await import("../src/stores/memory_deck_store.ts");
    const memory = createMemoryDeckStore();
    return {
      ...memory,
      head: async () => {
        throw new Error("disk on fire");
      },
    };
  };

  it("a principal the deck is denied to gets mcp/forbidden", async () => {
    const onError = vi.fn();
    const s = await open({
      store: await throwingHead(),
      auth: { authenticate: () => ({ id: "bob" }) },
      hooks: { onError },
    });
    const error = expectError(
      await s.call("deck_outline", { deckId: "d_AAAAAAAAAAAAAAAA" }),
      "mcp/forbidden",
    );
    const missing = await (async () => {
      await s.close();
      const t = await open({ auth: { authenticate: () => ({ id: "bob" }) } });
      return expectError(
        await t.call("deck_outline", { deckId: "d_AAAAAAAAAAAAAAAA" }),
        "mcp/forbidden",
      );
    })();
    expect(error).toEqual(missing);
    expect(onError).not.toHaveBeenCalled();
  });

  it("an allowed call is mcp/internal and reported", async () => {
    const onError = vi.fn<(e: ErrorEvent) => void>();
    const authorize = vi.fn((_r: AccessRequest) => true);
    const s = await open({ store: await throwingHead(), auth: { authorize }, hooks: { onError } });
    const error = expectError(
      await s.call("deck_outline", { deckId: "d_AAAAAAAAAAAAAAAA" }),
      "mcp/internal",
    );
    expect(JSON.stringify(error)).not.toContain("fire");
    expect(authorize.mock.calls[0]?.[0].deck).toBeUndefined();
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ errorId: error.errorId });
    expect((onError.mock.calls[0]?.[0].error as Error).message).toBe("disk on fire");
  });
});

describe("error results fit maxResultChars", () => {
  it("mcp/operation-failed with many diagnostics is shortened, the omitted ones counted", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      code: "op/unknown-op",
      severity: "error",
      path: `/ops/${i}`,
      message: `Operation ${i} is not known to the core and was rejected.`,
    }));
    const failing = spyTool("deck_create", async () => {
      throw new ToolError("mcp/operation-failed", "The batch was rejected.", {
        diagnostics: many as never,
      });
    });
    const maxResultChars = 1000;
    const s = await open({ limits: { maxResultChars } }, { tools: [failing.tool] });
    const outcome = await s.call("deck_create", {});
    const error = expectError(outcome, "mcp/operation-failed");
    const text = (outcome.result.content[0] as { text: string }).text;
    expect(text.length).toBeLessThanOrEqual(maxResultChars);
    expect(error.diagnostics?.length).toBeGreaterThan(0);
    expect(error.diagnostics).toEqual(many.slice(0, error.diagnostics?.length));
    expect(error.diagnosticsOmitted).toBe(60 - (error.diagnostics?.length ?? 0));
  });
});

describe("more pipeline rules", () => {
  it("a host ToolError with code mcp/internal from authenticate is an unexpected failure", async () => {
    const onError = vi.fn<(e: ErrorEvent) => void>();
    const thrown = new ToolError("mcp/internal", "secret text");
    const s = await open({
      auth: {
        authenticate: () => {
          throw thrown;
        },
      },
      hooks: { onError },
    });
    const error = expectError(await s.call("template_describe"), "mcp/internal");
    expect(error.message).toBe(`Internal error (errorId ${error.errorId}).`);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ errorId: error.errorId, error: thrown });
  });

  it("an empty deny gives the message 'The host rejected the call.'", async () => {
    const s = await open({ hooks: { beforeTool: () => ({ deny: "" }) } });
    const error = expectError(await s.call("template_describe"), "mcp/hook-rejected");
    expect(error.message).toBe("The host rejected the call.");
  });

  it("a principal id longer than 200 characters is mcp/internal; 200 is accepted", async () => {
    let id = "a".repeat(201);
    const s = await open({ auth: { authenticate: () => ({ id }) } });
    expectError(await s.call("template_describe"), "mcp/internal");
    id = "a".repeat(200);
    expectOk(await s.call("template_describe"));
  });

  it("'exactly one of file and base64' is refused before authorize is called", async () => {
    const authorize = vi.fn(() => true);
    const s = await open({ auth: { authorize } });
    for (const args of [{}, { file: "a.png", base64: "AAAA" }]) {
      expectError(await s.call("deck_import", args), "mcp/invalid-arguments");
      expectError(
        await s.call("asset_add", { deckId: "d_AAAAAAAAAAAAAAAA", ...args }),
        "mcp/invalid-arguments",
      );
    }
    expect(authorize).not.toHaveBeenCalled();
  });
});

describe("a store that breaks its contract, through the tools", () => {
  const cases: [string, (memory: DeckStore) => Partial<DeckStore>, string][] = [
    [
      "head answers a date without time",
      (memory) => ({
        head: async (id, ctx) => {
          const summary = await memory.head(id, ctx);
          return summary && { ...summary, meta: { ...summary.meta, updatedAt: "2026-12-04" } };
        },
      }),
      "deck_outline",
    ],
    [
      "get answers a record of another deck",
      (memory) => ({
        get: async (id, ctx) => {
          const record = await memory.get(id, ctx);
          return record && { ...record, id: "d_BBBBBBBBBBBBBBBB" };
        },
      }),
      "deck_outline",
    ],
    [
      "listAssets answers bad metadata",
      () => ({
        listAssets: async () =>
          [
            {
              id: "0123456789abcdef0123456789abcdef",
              meta: { type: "image/bmp", bytes: 1, width: 1, height: 1 },
            },
          ] as never,
      }),
      "deck_apply",
    ],
  ];

  it.each(cases)("%s: mcp/internal, not mcp/operation-failed", async (_name, patch, tool) => {
    const { createMemoryDeckStore } = await import("../src/stores/memory_deck_store.ts");
    const memory = createMemoryDeckStore();
    const onError = vi.fn();
    const s = await open({
      store: { ...memory, ...patch(memory) },
      auth: { authorize: () => true },
      hooks: { onError },
    });
    const { deckId } = expectOk(await s.call("deck_create", {}));
    const args =
      tool === "deck_apply"
        ? { deckId, ops: [{ op: "addSlide", layout: "title", slots: { title: "A" } }] }
        : { deckId };
    const error = expectError(await s.call(tool, args), "mcp/internal");
    expect(error.diagnostics).toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe("callbacks are methods of the host's objects", () => {
  it("hooks given as a class instance run with their state on this, all five", async () => {
    class Audit {
      readonly seen: string[] = [];
      #calls = 0;
      get calls(): number {
        return this.#calls;
      }
      beforeTool(e: ToolCallEvent) {
        this.#calls++;
        this.seen.push(`before:${e.tool}`);
      }
      afterTool(e: ToolResultEvent) {
        this.seen.push(`after:${e.tool}`);
      }
      onDeckChange(e: { type: string }) {
        this.seen.push(`change:${e.type}`);
      }
      onExport(e: { name: string }) {
        this.seen.push(`export:${e.name}`);
      }
      onError(e: ErrorEvent) {
        this.seen.push(`error:${(e.error as Error).message}`);
      }
    }
    const hooks = new Audit();
    const exporter = spyTool("deck_export", async (args, env) => {
      await env.exported({
        deckId: args.deckId as string,
        revision: 1,
        format: "pptx",
        name: "a.pptx",
        bytes: 1,
        delivery: "inline",
        uri: "lilideck://exports/x/a.pptx",
      });
      throw new Error("export bug");
    });
    const s = await open({ hooks }, { tools: [exporter.tool] });
    const deck = expectOk(await s.call("deck_create", {}));
    expectError(await s.call("deck_export", { deckId: deck.deckId }), "mcp/internal");
    expect(hooks.calls).toBe(2);
    expect(hooks.seen).toEqual([
      "before:deck_create",
      "change:created",
      "after:deck_create",
      "before:deck_export",
      "export:a.pptx",
      "error:export bug",
      "after:deck_export",
    ]);
  });

  it("auth given as a class instance works; authorize and authenticate get the host's object as this", async () => {
    class Keys {
      readonly users = new Map([["k1", "alice"]]);
      authenticate(request: { headers?: Readonly<Record<string, string>> }) {
        return { id: this.users.get(request.headers?.["x-api-key"] ?? "") ?? "nobody" };
      }
      authorize(request: AccessRequest) {
        return request.principal.id === "alice";
      }
    }
    const auth = new Keys();
    const s = await open({ auth }, { route: "http", headers: { "x-api-key": "k1" } });
    expectOk(await s.call("deck_create", {}));
    await s.close();

    const seen: unknown[] = [];
    const plain = {
      authenticate: function (this: unknown) {
        seen.push(this);
        return { id: "alice" };
      },
      authorize: function (this: unknown) {
        seen.push(this);
        return true;
      },
    };
    const t = await open({ auth: plain, store: createMemoryDeckStore() });
    expectOk(await t.call("deck_create", {}));
    expect(seen).toHaveLength(2);
    for (const self of seen) expect(self).toBe(plain);
  });

  it("this of a hook declared with function is the hooks object, never the settings", async () => {
    const seen: unknown[] = [];
    const hooks = {
      beforeTool: function (this: unknown) {
        seen.push(this);
      },
      afterTool: function (this: unknown) {
        seen.push(this);
      },
    };
    const s = await open({ hooks });
    expectOk(await s.call("template_describe"));
    expect(seen).toEqual([hooks, hooks]);
  });

  it("a plain object with an unknown key is still a TypeError; a class instance's own fields are not checked", () => {
    expect(() => createLilideckMcp({ hooks: { afterTool() {}, beforeTol() {} } as never })).toThrow(
      /options\/hooks\/beforeTol: unknown option/,
    );
    expect(() => createLilideckMcp({ auth: Object.assign(Object.create(null), { x: 1 }) })).toThrow(
      TypeError,
    );
    class Hooks {
      counter = 0;
      afterTool() {
        this.counter++;
      }
    }
    expect(() => createLilideckMcp({ hooks: new Hooks() })).not.toThrow();
    class Broken {
      afterTool = "log";
    }
    expect(() => createLilideckMcp({ hooks: new Broken() as never })).toThrow(
      /options\/hooks\/afterTool/,
    );
  });

  it("auth and hooks methods are read once at creation: a getter cannot answer the check and the call differently", async () => {
    const reads: Record<string, number> = {};
    const read = (name: string) => (reads[name] = (reads[name] ?? 0) + 1);
    let authenticated = 0;
    const auth = {
      // A function to the first read, nothing to any later one.
      get authenticate() {
        return read("authenticate") === 1 ? () => (authenticated++, null) : undefined;
      },
      get authorize() {
        read("authorize");
        return () => true;
      },
    };
    const hooks = {
      get beforeTool() {
        read("beforeTool");
        return () => {};
      },
    };
    const s = await open({ auth: auth as never, hooks });
    const atCreation = { authenticate: 1, authorize: 1, beforeTool: 1 };
    expect(reads).toEqual(atCreation);
    expectError(await s.call("template_describe"), "mcp/unauthenticated");
    expectError(await s.call("template_describe"), "mcp/unauthenticated");
    expect(authenticated).toBe(2);
    expect(reads).toEqual(atCreation);
  });
});

describe("the default logger", () => {
  it("writes an unexpected failure to console.error with the errorId returned to the agent", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const s = await open({
        auth: {
          authorize: () => {
            throw new Error("db down");
          },
        },
      });
      const failure = expectError(await s.call("template_describe"), "mcp/internal");
      expect(error).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls[0]?.[1])).toContain(failure.errorId);
      expect(error.mock.calls[0]?.[1]).toMatchObject({ error: expect.any(Error) });
      expect(log).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      log.mockRestore();
    }
  });

  it("a console.error that throws does not break the call; a host logger replaces the default", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {
      throw new Error("console broken");
    });
    try {
      const fail = () => {
        throw new Error("db down");
      };
      const s = await open({ auth: { authorize: fail } });
      expectError(await s.call("template_describe"), "mcp/internal");
      await s.close();
      error.mockClear();
      const logged = vi.fn();
      const t = await open({
        auth: { authorize: fail },
        logger: { debug() {}, info() {}, warn() {}, error: logged },
      });
      expectError(await t.call("template_describe"), "mcp/internal");
      expect(logged).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});

describe("ownerPolicy's reason", () => {
  it("names deck_list, for a foreign and a missing deck alike", async () => {
    let who = "alice";
    const s = await open({ auth: { authenticate: () => ({ id: who }) } });
    const deck = expectOk(await s.call("deck_create", {}));
    who = "bob";
    const foreign = expectError(
      await s.call("deck_outline", { deckId: deck.deckId }),
      "mcp/forbidden",
    );
    const missing = expectError(
      await s.call("deck_outline", { deckId: "d_AAAAAAAAAAAAAAAA" }),
      "mcp/forbidden",
    );
    expect(foreign).toEqual(missing);
    expect(foreign.message).toBe(
      "No deck with this id is available to you; list decks with deck_list.",
    );
    expect(await ownerPolicy()({ principal: { id: "bob" }, action: "deck:read" } as never)).toEqual(
      {
        allow: false,
        reason: "No deck with this id is available to you; list decks with deck_list.",
      },
    );
  });

  it("the default policy drops the deck_list hint when deck_list is disabled; ownerPolicy() keeps it", async () => {
    let who = "alice";
    const s = await open({
      auth: { authenticate: () => ({ id: who }) },
      disabledTools: ["deck_list"],
    });
    const deck = expectOk(await s.call("deck_create", {}));
    who = "bob";
    const foreign = expectError(
      await s.call("deck_outline", { deckId: deck.deckId }),
      "mcp/forbidden",
    );
    expect(foreign.message).toBe("No deck with this id is available to you.");
    expect(
      await ownerPolicy()({ principal: { id: "bob" }, action: "deck:read" } as never),
    ).toMatchObject({ reason: expect.stringContaining("deck_list") });
  });
});

describe("beforeTool gets the deck summary", () => {
  it("the same frozen summary authorize received", async () => {
    const summaries: unknown[] = [];
    const s = await open({
      auth: { authorize: (r) => (summaries.push(r.deck), true) },
      hooks: { beforeTool: (e) => void summaries.push(e.deck) },
    });
    const deck = expectOk(await s.call("deck_create", { title: "Q3" }));
    expectOk(await s.call("deck_outline", { deckId: deck.deckId }));
    const [, , fromAuthorize, fromHook] = summaries;
    expect(summaries[1]).toBeUndefined();
    expect(fromHook).toEqual(fromAuthorize);
    expect(fromHook).toMatchObject({ id: deck.deckId, revision: 1, meta: { title: "Q3" } });
    expect(Object.isFrozen(fromHook)).toBe(true);
    expect(Object.isFrozen((fromHook as { meta: object }).meta)).toBe(true);
  });
});

describe("what callbacks receive cannot reach other callbacks or the transport", () => {
  it("changing nested claims in a hook is not seen by later callbacks; uncloneable claims are mcp/internal", async () => {
    const claims = { roles: ["user"] };
    const seen: unknown[] = [];
    const s = await open({
      auth: { authenticate: () => ({ id: "alice", claims }) },
      hooks: {
        beforeTool: (e) => {
          try {
            (e.context.principal.claims?.roles as string[]).push("admin");
          } catch {
            // Frozen: refused.
          }
        },
        afterTool: (e) => void seen.push(structuredClone(e.principal?.claims)),
      },
    });
    expectOk(await s.call("template_describe"));
    expectOk(await s.call("template_describe"));
    expect(seen).toEqual([{ roles: ["user"] }, { roles: ["user"] }]);
    expect(claims.roles).toEqual(["user"]);
    await s.close();
    const t = await open({
      auth: { authenticate: () => ({ id: "alice", claims: { f: () => 1 } }) },
    });
    expectError(await t.call("template_describe"), "mcp/internal");
  });

  it("the context handed to the host's store is frozen", async () => {
    const memory = createMemoryDeckStore();
    const contexts: object[] = [];
    const store: DeckStore = {
      ...memory,
      create: (input, ctx) => (contexts.push(ctx), memory.create(input, ctx)),
      head: (id, ctx) => (contexts.push(ctx), memory.head(id, ctx)),
    };
    const s = await open({ store });
    const deck = expectOk(await s.call("deck_create", {}));
    expectOk(await s.call("deck_outline", { deckId: deck.deckId }));
    expect(contexts.length).toBeGreaterThanOrEqual(2);
    for (const context of contexts) expect(Object.isFrozen(context)).toBe(true);
  });

  it.each(ROUTES)(
    "callbacks get a derived signal: tampering with it in afterTool does not stop the response (%s)",
    async (_route, how) => {
      const signals: AbortSignal[] = [];
      const s = await open(
        {
          auth: { authorize: (r) => (signals.push(r.request.signal), true) },
          hooks: {
            afterTool: (e) => {
              signals.push(e.request.signal);
              Object.defineProperty(e.request.signal, "aborted", { get: () => true });
            },
          },
        },
        how,
      );
      const first = s.call("template_describe");
      expectOk(await first);
      expectOk(await s.call("template_describe"));
      expect(signals[0]).toBe(signals[1]);
      expect(signals[0]).not.toBe(signals[2]);
    },
  );
});

describe("an error result with a long value from the arguments fits maxResultChars", () => {
  it("drops data, then cuts the message", async () => {
    const maxResultChars = 300;
    const long = "T".repeat(5000);
    const failing = spyTool("template_describe", async () => {
      throw new ToolError("host/too-long", `Bad value '${long}'.`, { data: { value: long } });
    });
    const s = await open({ limits: { maxResultChars } }, { tools: [failing.tool] });
    const outcome = await s.call("template_describe");
    const error = expectError(outcome, "host/too-long");
    expect((outcome.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(
      maxResultChars,
    );
    expect(error.data).toBeUndefined();
    expect(error.message.startsWith("Bad value 'TTT")).toBe(true);
  });

  it("template names longer than a core label are refused without echoing them in full", async () => {
    const maxResultChars = 1000;
    const s = await open({ limits: { maxResultChars } });
    for (const tool of ["deck_create", "template_describe"]) {
      const outcome = await s.call(tool, { template: "T".repeat(100_000) });
      expectError(outcome, "mcp/invalid-arguments");
      expect((outcome.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(
        maxResultChars,
      );
    }
    expectError(
      await s.call("deck_create", { template: "t".repeat(64) }),
      "mcp/template-not-found",
    );
    expectError(await s.call("deck_create", { template: "t".repeat(65) }), "mcp/invalid-arguments");
  });
});
