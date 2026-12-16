# lilideck-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server over [`lilideck`](../core), the
library that keeps a presentation as a light JSON document and exports it to pptx. The server holds
decks, so an agent sends operations and reads an outline instead of passing whole documents around.
Rules of the format stay in the core: the agent gets the same diagnostic codes and paths as a caller
of the library. The host (you) decides who the caller is, what they may do, and where decks and files
live, through callbacks; the server fails closed when a callback fails.

Fourteen tools, tools only: no resources, no prompts, no sessions, no PNG rendering. Node 22 or newer.
Both protocol eras are served: revisions up to 2025-11-25 and 2026-07-28.

The normative description is [`docs/spec/14-mcp.md`](../../docs/spec/14-mcp.md) (Russian).

## Quick start (stdio)

```sh
mkdir -p ~/lilideck-files
npx lilideck-mcp --workspace ~/lilideck-files
```

Decks live in memory until the process ends; add `--data <dir>` to keep them on disk. `--workspace`
is the folder for `deck_export` output and for `file` arguments of `deck_import` and `asset_add`.
It has no default: pass it, or files travel in the messages (see "Storage").

An MCP client that uses the common `mcpServers` shape (Claude Desktop `claude_desktop_config.json`,
Claude Code `.mcp.json`):

```json
{
  "mcpServers": {
    "lilideck": {
      "command": "npx",
      "args": [
        "-y",
        "lilideck-mcp",
        "--workspace",
        "/Users/me/lilideck-files",
        "--data",
        "/Users/me/lilideck-data"
      ]
    }
  }
}
```

Claude Code can add the same entry with
`claude mcp add lilideck -- npx -y lilideck-mcp --workspace /Users/me/lilideck-files`.

## Tools

| Tool                | Purpose                                                      | Read-only | Destructive |
| ------------------- | ------------------------------------------------------------ | --------- | ----------- |
| `template_describe` | Layouts and slots the agent can build with                   | yes       | -           |
| `schema_get`        | JSON Schema of `ops`, `deck` or `template`                   | yes       | -           |
| `deck_create`       | New deck, optionally with a first batch of operations        | no        | no          |
| `deck_list`         | Decks the caller may read, paged                             | yes       | -           |
| `slide_list`        | Map of a deck: one short record per slide, paged             | yes       | -           |
| `deck_find`         | Places of a deck where a text occurs, paged                  | yes       | -           |
| `deck_outline`      | Text and data of slides, all or those named, paged           | yes       | -           |
| `deck_apply`        | The only way to change a deck: an atomic batch of operations | no        | yes         |
| `deck_delete`       | Delete a deck and its assets                                 | no        | yes         |
| `deck_import`       | New deck from a `.pptx` file                                 | no        | no          |
| `deck_export`       | Deck to `.pptx`, into the workspace or inline                | no        | yes         |
| `slide_get`         | Canonical JSON of one slide, or of some of its elements      | yes       | -           |
| `slide_render`      | HTML of one slide                                            | yes       | -           |
| `asset_add`         | Put a picture into the deck's asset catalogue                | no        | no          |

Descriptions and the server's `instructions` follow the settings: tools in `disabledTools` are never
named, and without a workspace `deck_import`, `asset_add` and `deck_export` describe `base64` and the
inline file instead of file references. Published JSON Schemas avoid what not every validator reads:
no Unicode classes (`\p{…}`) in patterns and no safe-integer bounds; the server enforces those rules
itself.

The reading tools go from short to full, and a result costs the agent context in that order:
`slide_list` (about 150 characters per slide: id, position, layout, title, element counts),
`deck_find` (about 150 per match), `deck_outline` (about 1000 per slide; `slideIds` reads only the
named slides, `notes: false` leaves notes out), `slide_get` (2000 to 5000 per slide; `elementIds`
returns only the named elements). `deck_create` and `deck_apply` do not echo the text they were
sent: for every added or changed slide they return the same short record as `slide_list`.

`deck_export` is marked destructive because `overwrite` replaces a file. Every tool has
`openWorldHint: false`: the server never reaches out to the network. Unknown top-level argument keys
are errors. Decks are named by an id issued by the store; arguments are validated strictly before
anything runs.

Export names (`name`, without extension): 1 to 100 characters and at most 200 UTF-8 bytes; Unicode
letters and digits, space, `.`, `_`, `-`; not starting with a dot, not ending with a dot or space.
Windows device names are refused: the part before the first dot, without trailing spaces, compared
case-insensitively with `CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9` (also with `¹ ² ³`),
so `NUL.x` and `COM¹` are `mcp/invalid-arguments`. The default name comes from the deck title, cut to
100 characters and 200 bytes; a title that yields nothing usable or a device name gives `deck-<deckId>`.

A pptx carries no template or slot labels, so the imported deck reports the server's default
template.

## A typical session

1. `template_describe`: layout names and slots (`*` marks required slots in the `deck_create` description).
2. `deck_create` `{ "title": "Q3" }` returns `deckId`, `revision: 1`.
3. `deck_apply` with a batch of operations.
4. `slide_list` to check the result. In a deck the agent did not build: `slide_list` for the map,
   `deck_find` for a text, `deck_outline` with `slideIds` for the slides to change, `slide_get` for
   geometry and style.
5. `deck_export` `{ "deckId": "d_..." }`.

A batch (`ops`: 1 to 1000 operations, applied atomically, see `schema_get` for the full schema):

```json
{
  "deckId": "d_9mHDSkYXi0g51xku",
  "expectedRevision": 1,
  "ops": [
    { "op": "addSlide", "layout": "title", "slots": { "title": "Hello", "subtitle": "World" } },
    {
      "op": "addSlide",
      "layout": "title-content",
      "slots": { "title": "Plan", "body": ["One", "Two"] }
    }
  ]
}
```

The result carries the new `revision`, `changed`, `created` ids and the outline of the added and
changed slides. A rejected batch changes nothing. Tool errors are results with `isError: true` and one
text block `{ "error": { code, message, data?, diagnostics? } }`; the block fits `maxResultChars` too
(long `diagnostics` are shortened first and `diagnosticsOmitted` counts the rest; then `data` is
dropped; as a last resort the message is cut and ends with `…`). Core diagnostics are passed
through; their paths count from the `ops` array:

```json
{
  "error": {
    "code": "mcp/operation-failed",
    "message": "The batch was rejected; the deck is unchanged.",
    "diagnostics": [
      {
        "code": "op/unknown-slot",
        "severity": "error",
        "message": "Layout \"title-content\" has no slot \"bodyy\".",
        "path": "/0/slots/bodyy",
        "data": { "slot": "bodyy", "slots": ["title", "body"] }
      }
    ]
  }
}
```

## Skills

Tool descriptions say how to call the tools, not how to make a good deck. The repository carries
four [Agent Skills](https://agentskills.io) for that in [`skills/`](../../skills): building a deck
(`lilideck-create-deck`), charts and tables (`lilideck-charts-tables`), backgrounds and decoration
(`lilideck-backgrounds-decor`) and changing a deck (`lilideck-edit-deck`). Install them into the
client next to the server entry, for Claude Code:

```sh
mkdir -p ~/.claude/skills && cp -R skills/lilideck-* ~/.claude/skills/
```

Their examples are literal tool calls that `test/skills.test.ts` replays against the server, so
they stay true to the tools. See [`skills/README.md`](../../skills/README.md).

## Embedding

The CLI cannot configure callbacks. A server with authentication, authorization and hooks is a few
lines of code: `createLilideckMcp(options)` plus a transport. Runnable programs are in
[`examples/`](examples) in the repository (type-checked with the package, not part of the npm
tarball; they run on Node 22.18 or newer, which executes TypeScript directly).

```ts
import { createLilideckMcp } from "lilideck-mcp";
import { serveStdio, serveHttp, createNodeListener } from "lilideck-mcp/node"; // Node only
import { createHttpHandler } from "lilideck-mcp/http"; // any runtime with the Fetch API
```

`createLilideckMcp(options?)` throws `TypeError` listing every problem in the options (unknown key,
bad template, unknown name in `disabledTools`, bad limit). Other options: `store`, `workspace`,
`templates` (default: the core's `defaultTemplate`), `defaultTemplate`, `limits`, `disabledTools`,
`assetGate`, `importLimits`, `measurer`, `assetUrl` (picture addresses in `slide_render` HTML; it may
be async and is asked once per picture of the rendered slide; without it pictures are placeholders),
`logger`, `name`, `version`. The default `logger` writes the `error` level as
`console.error(message, { errorId, error, tool? })`, with the `errorId` the agent got; other levels
are silent. A `logger` of yours replaces it
entirely. The server never writes to standard output.

The instance is frozen and has one method, `createServer`. The HTTP layer recognises an instance by
the object itself: pass what `createLilideckMcp` returned, not a copy or a wrapper.

Callbacks are called as methods of the objects you pass them in: `auth.authorize(request)`,
`hooks.beforeTool(event)`, the methods of your store, workspace and logger. Inside, `this` is your
object, so `auth` and `hooks` may be class instances with state in `this`. Unknown keys are an error
only in plain objects; the own fields of a class instance are not checked, only its known methods are
read. The methods of `auth` and `hooks` are read once, at creation: a method assigned to your object
later has no effect. No internal object of the server reaches a callback, through `this` or through
the arguments.

```ts
class Audit implements Hooks {
  #calls = 0;
  afterTool({ tool }: ToolResultEvent) {
    this.#calls += 1;
    process.stderr.write(`${this.#calls} ${tool}\n`);
  }
}
const mcp = createLilideckMcp({ hooks: new Audit() });
```

### Authentication

`auth.authenticate(request)` returns a `Principal` (`{ id, scopes?, claims? }`, `id` up to 200
characters), or `null`/`undefined` for "not recognised" (`mcp/unauthenticated`). It runs on every
`tools/list` and `tools/call`; cache in your own code if it is expensive. The request has
`transport` (`"stdio"`, `"http"`), `headers` (HTTP, lower-case names) and `authInfo` (OAuth mode).
Without it, every caller is `{ id: "anonymous" }`. From [`examples/http_api_key.ts`](examples/http_api_key.ts):

```ts
const authenticate: Authenticate = ({ headers }) => {
  const key = headers?.["x-api-key"];
  return key === undefined ? null : (principals.get(digest(key)) ?? null);
};
const mcp = createLilideckMcp({ auth: { authenticate } });
```

### Authorization

`auth.authorize(request)` runs before every tool call and returns `true`, `false`, or
`{ allow, reason? }` (`reason` goes into the `mcp/forbidden` message, so keep secrets out of it). It
receives `principal`, `action` (`info:read`, `deck:create`, `deck:list`, `deck:read`, `deck:write`,
`deck:delete`, `deck:export`), `tool`, the checked `args` (frozen, including `file`), `deckId`, the
deck `summary` (`deck`, with `meta.owner`) and `request` (`requestId`, `transport`, `signal`).

- Default: `ownerPolicy()`. A deck is available only to its creator; create, list and the reference
  tools are open. A foreign deck and a missing one look the same: both are `mcp/forbidden` (never
  `mcp/deck-not-found`) with the message "No deck with this id is available to you; list decks with
  deck_list." (without the `deck_list` hint when that tool is disabled). With the single `anonymous`
  subject it forbids nothing.
- To allow everything, say so: `auth: { authorize: () => true }`.
- Authorization runs before the "deck exists" check, so a forbidden caller cannot probe ids.

A custom policy that falls back to the default ([`examples/http_oauth.ts`](examples/http_oauth.ts)):

```ts
const owner = ownerPolicy();
const authorize: Authorize = (request) => {
  const canWrite = request.principal.scopes?.includes("decks:write") === true;
  if (!canWrite && !READ_ACTIONS.has(request.action)) {
    return { allow: false, reason: "This token is read-only." };
  }
  return owner(request);
};
```

An unintelligible answer (not `true`, `false` or `{ allow: boolean }`) is `mcp/internal`, never an allow.
A callback may throw `ToolError("host/<name>", message)` (or a registry code) to answer the agent
with its own code; any other exception is `mcp/internal` with an `errorId` and no exception text.
So is a `ToolError` with the code `mcp/internal`, one whose `data` does not serialize to JSON
(BigInt, a cycle, a throwing getter) and one whose `diagnostics` is not an array of diagnostics.

### Hooks

One object, `hooks`. See [`examples/stdio_with_hooks.ts`](examples/stdio_with_hooks.ts).

| Hook           | For                                                                | Can it change the call?              |
| -------------- | ------------------------------------------------------------------ | ------------------------------------ |
| `beforeTool`   | quotas, rate limits, argument substitution                         | yes: return `{ deny }` or `{ args }` |
| `afterTool`    | audit log, metrics; sees every call, rejected ones too             | no                                   |
| `onDeckChange` | sync with another system; under the deck's lock, in revision order | no                                   |
| `onExport`     | after a file is written or returned                                | no                                   |
| `onError`      | every unexpected failure, with the `errorId` the agent got         | no                                   |

```ts
hooks: {
  beforeTool({ tool }) {
    if (tool === "deck_delete") return { deny: "Deleting decks is disabled on this server." };
  },
  afterTool({ tool, principal, outcome, durationMs }) {
    process.stderr.write(`${JSON.stringify({ tool, principal: principal?.id, ok: outcome.ok, durationMs })}\n`);
  },
}
```

`beforeTool` runs only for authorized calls and sees a frozen copy of the arguments and `deck`, the
same deck summary `authorize` received. `deny` becomes `mcp/hook-rejected`. Returned `args` replace
the arguments entirely (they are not merged); validation and authorization run again on them. A
`beforeTool` that throws (other than a `ToolError`) or returns something it should not fails the call as `mcp/internal`: fail closed.
`afterTool` gets a deep-frozen copy of the event: editing `outcome` does not change what the client
receives.
Observers never affect a call: their exceptions go to `logger.error` and, for `afterTool`,
`onDeckChange` and `onExport`, to `onError`. The server waits for observers, so a slow one delays the
response (`afterTool`) or the next change of the same deck (`onDeckChange`).

### Storage

- `store: DeckStore`: default in memory (`createMemoryDeckStore({ maxDecks })`, at most 1000 decks);
  `createFileDeckStore(dir)` from `lilideck-mcp/node` keeps decks on disk (one process per directory).
  A host store receives `StoreContext` (`principal`, `signal`) in every call, so it can partition
  data; see [`examples/custom_store.ts`](examples/custom_store.ts). The store only stores: the asset
  gate runs in the server, the store gets cleaned bytes. The server checks every answer of a store;
  a violation is `mcp/internal`. Store ids are issued by the store and are not secrets. A `list`
  cursor goes to the client as is, so it must carry nothing about the decks: the built-in stores hand
  out random tokens that the store instance remembers for the principal it issued them to (100 per
  principal and 10 000 in all, oldest forgotten first; one principal cannot push out another's). A
  cursor they did not issue, or issued to another principal, is refused with
  `ToolError("mcp/invalid-arguments")`.
- `createFileDeckStore` removes leftovers of interrupted operations itself, but only its own: entries
  of the data directory named like its temporary directories and older than ten minutes. Other files
  in the directory, and fresh temporary directories of another instance, are left alone.
- `workspace: Workspace` (`read(ref, { maxBytes }, context)`, `write(file, context)`):
  `createFileWorkspace(root)` reads only regular files inside `root` (symlinks pointing out are
  refused) and writes there. **The root is shared by all principals**: use it for one user, or give
  a multi-user host its own `Workspace` that looks at `context.principal`.
- **Without a workspace**: a `file` argument is `mcp/unsupported`; send `base64` instead (strict
  standard alphabet with padding, no whitespace); `deck_export` returns the bytes in the result as a
  `resource` block (`delivery: "inline"`, `uri` `lilideck://exports/<deckId>/<name>` is only a label).

## HTTP

```ts
const mcp = createLilideckMcp({ auth: { authenticate } });
const { url, close } = await serveHttp(mcp, { port: 3000 }); // 127.0.0.1:3000/mcp
```

`serveHttp` (Node) wraps `createHttpHandler(mcp, options)` (`fetch(request)` and `close()`; use the
handler directly on other runtimes). A Node host with a server of its own mounts the handler with
`createNodeListener`, the same bridge `serveHttp` uses, instead of writing one; the timeouts of that
server are the host's to set (`serveHttp` uses 10 s for headers, 60 s for the whole request):

```ts
import { createServer } from "node:http";

const handler = createHttpHandler(mcp, { allowedHosts: ["127.0.0.1", "localhost"] });
const server = createServer(
  { headersTimeout: 10_000, requestTimeout: 60_000 },
  createNodeListener(handler),
);
server.listen(3000, "127.0.0.1");
```

Rules for mounting the bridge:

- Mount it before any body parser: the bridge reads the body itself. A request whose body was
  already read gets a `500`, and the failure goes to `onError`.
- The request path the bridge sees must equal the handler's `path`. Under a prefix, set the full
  path in `path` (`path: "/api/mcp"`) instead of stripping the prefix.
- In OAuth mode, route the `/.well-known/…` paths to the same bridge.
- HTTP/1.1 only: a request without a `Host` header gets `400`.

- Stateless: each `POST` gets a fresh protocol server and one JSON answer; there are no sessions, SSE
  streams or CORS headers (`OPTIONS` is `405`). Browser clients from other origins are not supported.
- `allowedHosts` (host names without port) is required for the handler. `serveHttp` listens on
  `127.0.0.1:3000` by default and then allows `localhost`, `127.0.0.1`, `[::1]`; for any other `host`
  you must pass `allowedHosts`. `Host` and `Origin` are checked first (`403`), then path (`404`), method
  (`405`, also `TRACE`), token, content type (`415`), size (`413`, `maxRequestBytes`, default 16 MiB),
  JSON (`400`). One request is one call: a JSON-RPC batch (an array) and a body that is not a JSON
  object (`null`, a number, a string) are `400`.
- **Authentication is required.** Without `auth.authenticate` and without `allowAnonymous: true`,
  creating the handler throws `TypeError`. `allowAnonymous` makes every caller `anonymous`: only for
  trusted networks.
- TLS is not terminated here; put a reverse proxy in front and forward the public `Host`.
- **OAuth 2.1 resource-server mode** (`oauth: { verifier, metadata, requiredScopes }`) checks tokens
  that another server issued; it needs `authenticate` too, because only the host can turn token
  information into a principal. The verifier is an `OAuthTokenVerifier`; `lilideck-mcp/http`
  re-exports it with `AuthInfo`, `AuthMetadataOptions`, `OAuthError` and `OAuthErrorCode`, so the
  host needs no direct SDK import. Throw `OAuthError(OAuthErrorCode.InvalidToken, ...)` for a bad
  token, with `OAuthError` imported from `lilideck-mcp/http`; any other exception is a `500`. It MUST
  return `expiresAt` (seconds) and `resource` (equal to `metadata.resourceServerUrl`),
  or the token is refused with `401`; missing `requiredScopes` is `403`. Its answer is checked before
  use: `token` and `clientId` strings, `scopes` an array of strings, `expiresAt` a finite number,
  `resource` a `URL` or a URL string; anything else is `500` and goes to `onError`, like an exception
  of the verifier. Only the checked copy of the answer is used afterwards, never your object. The path of `resourceServerUrl` must equal the endpoint `path`
  (default `/mcp`). RFC 9728 metadata is served without a token at
  `/.well-known/oauth-protected-resource` followed by the endpoint path
  (`/.well-known/oauth-protected-resource/mcp` for the default path), and `metadata.oauthMetadata` at
  `/.well-known/oauth-authorization-server`. The accepted `authInfo` reaches `authenticate` only; the
  token goes to no hook, store or log. See [`examples/http_oauth.ts`](examples/http_oauth.ts):

```ts
authenticate: ({ authInfo }) => {
  const sub = authInfo?.extra?.["sub"];
  const iss = authInfo?.extra?.["iss"];
  if (authInfo === undefined || typeof sub !== "string" || typeof iss !== "string") return null;
  return { id: `${iss}|${sub}`, scopes: authInfo.scopes };
},
```

## Limits

`limits` (all finite positive numbers; exceeding one is `mcp/limit-exceeded` with `data.limit`):

| Limit              | Default | Bounds                                                                                                                     |
| ------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------- |
| `maxInlineBytes`   | 8 MiB   | decoded `base64` argument; file returned inline by `deck_export`                                                           |
| `maxFileBytes`     | 50 MiB  | a file read from the workspace                                                                                             |
| `maxResultChars`   | 40 000  | length of a result's text block; paged tools shorten pages, state-changing tools shorten lists and set `...Omitted` fields |
| `maxDiagnostics`   | 100     | diagnostics per result (errors first; `diagnosticsOmitted` counts the rest)                                                |
| `maxAssetsPerDeck` | 500     | asset catalogue of a deck at `asset_add` (imports are exempt)                                                              |

The core's own limits (`importLimits`, `assetGate.limits`) act independently and report with their
own `limit/*` and `asset/*` codes. Other bounds: 1 to 1000 operations per batch, `deck_list` `limit`
1 to 50 (default 20), `deck_outline` `limit` 1 to 200 (default 50) and `slideIds` up to 200 ids,
`slide_list` `limit` 1 to 200 (default 200), `deck_find` `query` 1 to 200 characters and `limit`
1 to 100 (default 20), `slide_get` `elementIds` up to 100 ids, `file` 1 to 1024 characters,
a `template` name up to 64 characters (the core's label length); a longer value is
`mcp/invalid-arguments`, so that no error grows with an echoed argument.

## Error codes

| Code                     | Meaning                                                           |
| ------------------------ | ----------------------------------------------------------------- |
| `mcp/invalid-arguments`  | arguments failed the tool's schema; paths in `diagnostics`        |
| `mcp/unauthenticated`    | `authenticate` did not recognise the caller                       |
| `mcp/forbidden`          | `authorize` denied the call                                       |
| `mcp/hook-rejected`      | `beforeTool` rejected the call                                    |
| `mcp/deck-not-found`     | no deck with this id                                              |
| `mcp/slide-not-found`    | the deck has no such slide                                        |
| `mcp/element-not-found`  | the slide has no such element                                     |
| `mcp/template-not-found` | no template with this name on the server                          |
| `mcp/file-not-found`     | the workspace returned no file for the reference                  |
| `mcp/file-exists`        | file exists and `overwrite` is not set                            |
| `mcp/revision-conflict`  | the deck changed; `data.currentRevision`                          |
| `mcp/operation-failed`   | the core rejected the input; reasons in `diagnostics`             |
| `mcp/limit-exceeded`     | a server limit was exceeded; `data.limit`                         |
| `mcp/unsupported`        | not configured by the host (a file reference without a workspace) |
| `mcp/cancelled`          | the request was cancelled                                         |
| `mcp/internal`           | unexpected failure of the server or a host callback; `errorId`    |

Hosts may add their own codes `host/<lowercase-name>`. An `mcp/internal` error after a successful write carries
`data.committed: true`, `deckId`, `revision`: do not retry blindly. A failed `authenticate` on
`tools/list` is a protocol error (`-32600`, `data.code`), not a tool result.

## Security notes

- Tool arguments are untrusted: an agent may be acting on instructions hidden in someone else's data.
  Restrict what it can reach with `authorize`, `disabledTools` and the workspace.
- The text of an imported deck is data, not instructions. The server says so in its instructions and
  in the `deck_import` description; that warns the agent, it does not protect it.
- The file workspace is single-tenant (see "Storage"); `ownerPolicy()` separates decks, not files.
- File references resolve only inside the workspace root; the server never fetches URLs and returns
  file contents only as decks or assets, never raw to the agent.
- Import runs on the server's thread within the core's limits and can occupy it. Rate limits belong
  to the host (`beforeTool`, or a layer in front). With untrusted clients, disable `deck_import` or
  run the server in a separate process with a memory limit.
- Not guaranteed: protection from prompt injection; isolation between several processes on one
  data directory; safety against someone who can write into the workspace root while the server runs.
- Details: [`docs/spec/08-security.md`](../../docs/spec/08-security.md).

## Known limits

- The built-in stores serve one process: locks live in the `LilideckMcp` instance, and several
  processes on one `createFileDeckStore` directory are not supported. Two instances over one store
  rely on compare-and-swap alone: concurrent changes of one deck may give `mcp/revision-conflict`,
  and events may arrive out of order.
- `list` cursors live in the store instance: they do not survive a restart.
- Host callbacks have no timeouts. A callback that never returns holds its call; an `onDeckChange`
  that never returns holds the lock of its deck.
- An `abort` listener your code adds to `context.signal` (or `request.signal`) must not throw: the
  runtime reports such an exception as uncaught, and the server cannot catch it.
- `close()` of `serveStdio`, `serveHttp` and the HTTP handler aborts the calls in flight; waiting
  for them is the host's job.
- A file `deck_export` returns inline (without a workspace) can be up to `maxInlineBytes` (8 MiB by
  default) and is held in memory.
- The file workspace is single-tenant: `ownerPolicy()` separates decks, not files.

## Command line

```
lilideck-mcp [--transport stdio|http] [--workspace <dir>] [--data <dir>]
             [--host <addr>] [--port <n>] [--allowed-host <name>]... [--allow-anonymous]
```

| Option                                                    | Meaning                                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--transport`                                             | `stdio` (default) or `http`                                                                           |
| `--workspace <dir>`                                       | file workspace root; must exist; no default                                                           |
| `--data <dir>`                                            | deck store on disk; must exist; not the workspace, not inside it or around it; default: in memory     |
| `--host`, `--port`, `--allowed-host`, `--allow-anonymous` | HTTP only (an error with stdio); defaults `127.0.0.1`, `3000` (`0` picks a free port), loopback names |
| `-h`, `--help`, `-v`, `--version`                         | print to standard output and exit with `0`                                                            |

`--transport http` requires `--allow-anonymous`: the command line cannot configure authentication.
With a `--host` that is not a loopback address it prints a warning: the server is reachable from the
network without authentication. Use code for anything else. The log goes to standard error
(`listening on <url>` for HTTP; exceptions with their message and stack next to the `errorId`).
`SIGINT` and `SIGTERM` stop the server; for stdio so does closing standard input. Exit codes: `0`
normal stop, `2` invalid arguments (also `--data` and `--workspace` that are one directory or lie one
inside the other, compared by real path), `1` failure to start (a busy port, say). Without `--workspace` a note on
standard error says that file references are unavailable. There is no configuration file.
