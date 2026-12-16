/**
 * The pieces of `examples/` that can be exercised without a socket: the API-key
 * `authenticate`, the OAuth `authenticate`, `verifier` and read-only `authorize`, the
 * hooks of the stdio example, and the per-principal store and workspace. The programs
 * themselves (`main`) start servers and are only type-checked.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OAuthError as SdkOAuthError } from "@modelcontextprotocol/server";
import { createDeck } from "lilydeck";
import { OAuthError, type AuthInfo } from "lilydeck-mcp/http";
import { afterEach, describe, expect, it } from "vitest";
import { createApiKeyAuthenticate } from "../examples/http_api_key.ts";
import { RESOURCE, authenticate, authorize, verifier } from "../examples/http_oauth.ts";
import { createHooks } from "../examples/stdio_with_hooks.ts";
import { perPrincipalWorkspace, scopeByPrincipal } from "../examples/custom_store.ts";
import { createMemoryDeckStore } from "../src/stores/memory_deck_store.ts";
import type { AccessRequest, CallContext, DeckSummary } from "../src/types.ts";
import { semanticExampleOps, tinyPng } from "./support/fixtures.ts";
import { connect, expectError, expectOk, type Session } from "./support/harness.ts";
import { storeContext } from "./support/stored_decks.ts";

let session: Session | undefined;
let directory: string | undefined;
afterEach(async () => {
  await session?.close();
  session = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe("http_api_key.ts", () => {
  const authenticateKey = createApiKeyAuthenticate({ alice: "key-a", bob: "key-b" });
  const request = (headers?: Record<string, string>) => ({
    transport: "http",
    ...(headers === undefined ? {} : { headers }),
  });

  it("maps a known key to its principal and refuses everything else", async () => {
    expect(await authenticateKey(request({ "x-api-key": "key-a" }))).toEqual({ id: "alice" });
    expect(await authenticateKey(request({ "x-api-key": "key-b" }))).toEqual({ id: "bob" });
    expect(await authenticateKey(request({ "x-api-key": "key-c" }))).toBeNull();
    expect(await authenticateKey(request({}))).toBeNull();
    expect(await authenticateKey(request())).toBeNull();
  });

  it("with the default owner policy, the second key does not see the first one's deck", async () => {
    const headersOf = (key: string) => ({ "x-api-key": key });
    session = await connect(
      { auth: { authenticate: authenticateKey } },
      { headers: headersOf("key-a"), route: "http" },
    );
    const { deckId } = expectOk(await session.call("deck_create", {}));
    expectOk(await session.call("deck_outline", { deckId }));
    await session.close();

    session = await connect(
      { auth: { authenticate: authenticateKey } },
      { headers: headersOf("key-b"), route: "http" },
    );
    expectError(await session.call("deck_outline", { deckId }), "mcp/forbidden");
  });
});

describe("http_oauth.ts", () => {
  it("the verifier returns the fields the HTTP layer demands", async () => {
    const info = await verifier.verifyAccessToken("demo-token");
    expect(info.expiresAt).toBeGreaterThan(Date.now() / 1000);
    expect(info.resource?.href).toBe(RESOURCE.href);
    const refusal = await verifier.verifyAccessToken("nope").catch((error: unknown) => error);
    // The class re-exported by lilydeck-mcp/http is the SDK's own: the HTTP layer maps it to 401.
    expect(refusal).toBeInstanceOf(OAuthError);
    expect(OAuthError).toBe(SdkOAuthError);
  });

  it("authenticate maps issuer and subject to a principal; authorize is read-only by scope", async () => {
    const info: AuthInfo = await verifier.verifyAccessToken("demo-token");
    const principal = await authenticate({ transport: "http", authInfo: info });
    expect(principal).toEqual({ id: "https://auth.example.com|alice", scopes: info.scopes });
    expect(await authenticate({ transport: "http" })).toBeNull();

    const reader = { id: "reader", scopes: ["decks:read"] };
    const summary = (owner: string): DeckSummary => ({
      id: "d_x",
      revision: 1,
      slideCount: 0,
      meta: { owner, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
    });
    const ask = (
      p: { id: string; scopes?: string[] },
      action: AccessRequest["action"],
      owner = "reader",
    ) =>
      authorize({
        principal: p,
        action,
        tool: "deck_apply",
        args: {},
        deck: summary(owner),
        request: { requestId: 1, transport: "http", signal: new AbortController().signal },
      });
    expect(await ask(reader, "deck:read")).toBe(true);
    expect(await ask(reader, "deck:write")).toEqual({
      allow: false,
      reason: "This token is read-only.",
    });
    expect(await ask({ ...reader, scopes: ["decks:read", "decks:write"] }, "deck:write")).toBe(
      true,
    );
    // The owner policy still applies after the scope check.
    expect(
      await ask({ id: "writer", scopes: ["decks:write"] }, "deck:write", "someone-else"),
    ).toEqual({
      allow: false,
      reason: "No deck with this id is available to you; list decks with deck_list.",
    });
  });
});

describe("stdio_with_hooks.ts", () => {
  it("beforeTool rejects deck_delete; afterTool and onDeckChange write log lines", async () => {
    const lines: string[] = [];
    session = await connect({ hooks: createHooks((line) => void lines.push(line)) });
    const { deckId } = expectOk(await session.call("deck_create", { ops: semanticExampleOps() }));
    expectError(await session.call("deck_delete", { deckId }), "mcp/hook-rejected");
    const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(records).toContainEqual({ deckChange: "created", deckId, revision: 1 });
    expect(records).toContainEqual(
      expect.objectContaining({ audit: "deck_delete", ok: false, code: "mcp/hook-rejected" }),
    );
  });
});

describe("custom_store.ts", () => {
  it("scopeByPrincipal hides a deck from other principals, like a missing one", async () => {
    const store = scopeByPrincipal(createMemoryDeckStore());
    const alice = storeContext("alice");
    const bob = storeContext("bob");
    const deck = createDeck({ size: { w: 960, h: 540 } });
    const record = await store.create({ deck, owner: "alice", assets: [] }, alice);

    expect((await store.head(record.id, alice))?.id).toBe(record.id);
    expect(await store.head(record.id, bob)).toBeUndefined();
    expect(await store.get(record.id, bob)).toBeUndefined();
    expect(await store.update(record.id, { deck, expectedRevision: 1 }, bob)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await store.delete(record.id, bob)).toBe(false);
    expect((await store.list({ limit: 10 }, bob)).decks).toEqual([]);
    expect((await store.list({ limit: 10 }, alice)).decks).toHaveLength(1);
    expect(await store.delete(record.id, alice)).toBe(true);
  });

  it("perPrincipalWorkspace keeps files of different principals apart", async () => {
    directory = await mkdtemp(join(tmpdir(), "lilydeck-example-"));
    const workspace = perPrincipalWorkspace(directory);
    const context = (id: string): CallContext => ({
      requestId: 1,
      transport: "test",
      signal: new AbortController().signal,
      principal: { id },
    });
    const file = {
      deckId: "d_x",
      name: "a.png",
      mimeType: "image/png",
      bytes: tinyPng(),
      overwrite: false,
    };
    expect(await workspace.write(file, context("alice"))).toMatchObject({ file: "a.png" });
    expect(await workspace.read("a.png", { maxBytes: 1000 }, context("alice"))).toEqual(tinyPng());
    expect(await workspace.read("a.png", { maxBytes: 1000 }, context("bob"))).toBeUndefined();
    // A principal id is free text: it must not leave the base directory.
    expect(await workspace.read("a.png", { maxBytes: 1000 }, context("../alice"))).toBeUndefined();
  });
});
