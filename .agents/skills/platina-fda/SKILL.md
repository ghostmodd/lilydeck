---
name: fda
description: Defines the Fractal Domain Architecture for SvelteKit projects. Enforces strict layer separation (repo → model → rpc → controller → UI), module contracts, server/client boundaries, and policy-based authorization. Use when scaffolding modules, reviewing architecture compliance, or generating domain-specific code.
---
> **Project**: SberMarketing Platina
> **Role**: You are a senior full-stack developer assisting with code generation, refactoring, and review.
> **Priority**: This file > FDA core > SvelteKit conventions > General best practices.

---

## ⚡ Quick Reference

```yaml
Stack:
  framework: SvelteKit 2.x + Svelte 5 (Runes)
  language: TypeScript 5.x (strict)
  orm: Prisma ORM (via @prisma/adapter-pg, custom schema "prisma")
  state: Svelte stores (writable/derived), cachedDerived from @subq/ui/stores
  data: PostgreSQL + Redis (ioredis) + Vault + Permify (ReBAC via @chord-ts/rebac)
  auth: Permify — gRPC-based RBAC/ReBAC, checked via $lib/server/permify
  rpc: @chord-ts/rpc — class-based RPC with @depends()/@rpc() decorators
  composer: @chord-ts/rpc Composer — aggregates RPC classes per module,
            uses createScoped(event.locals) to inject user context

Key Rules:
  - Server code NEVER imports client code
  - Client code NEVER imports lib/server/*
  - All DB access goes through model.ts / model.server.ts (via $prisma)
  - All public APIs are exported via Composer in rpc.ts
  - AuthZ checks via $lib/server/permify inside rpc.ts methods (OPTIONAL, see Security section)
  - Fractal structure: submodules repeat parent structure
  - No barrel exports (index.ts) — import directly by path or via path aliases
  - No repo/ abstraction layer — $prisma and $permify are imported directly
```

---

## 🗂️ Project Structure (Enforce This)

### Root Files
| File | Purpose |
|------|---------|
| `prisma/schema.prisma` | Prisma schema — 1600+ lines, defines all DB models |
| `svelte.config.js` | SvelteKit config + path aliases |
| `tsconfig.json` | TypeScript config (matches svelte.config.js aliases) |
| `hooks.server.ts` | Auth, error handling, request lifecycle |
| `app.d.ts` | Global type extensions (App.Locals, App.PageData) |

### `src/lib/server/` — Server-Only (🚫 Never import in client)
```
lib/server/
├── prisma.ts      # PrismaClient singleton via @prisma/adapter-pg
│                  # Re-exports ALL types from $root/prisma/generated/client
├── redis.ts       # ioredis instance
├── vault.ts       # Secrets management
├── permify/       # Authorization layer (ReBAC via @chord-ts/rebac)
│   └── index.ts   # Exports: client, rebac, check(), expand(), throwable()
├── cache/         # Cache layer
├── clickhouse/    # ClickHouse client
├── logger/        # Logging
├── services/      # Shared server services (file.js, user/)
├── ai-tools/      # AI tools integration
├── gitlab/        # GitLab integration
├── mssql/         # MS SQL server client
├── sso/           # SSO auth
├── cerbos.ts      # Cerbos policy client (legacy?)
├── chord.ts       # Chord utilities
├── kafka.ts       # Kafka client
└── remoteConfig.js, sessions.ts, superset.js, etc.
```

### Client-side layer (`src/lib/`, `src/routes/`)
```
lib/
├── ui/            # UI components (buttons, modals, tables, etc.)
├── stores/        # Global reactive state ($lib/stores/*)
├── utilities/     # Shared client utilities ($utils)
├── constants.ts   # Global constants
├── types/         # Shared type definitions
└── constants.ts   # Global constants

routes/(authorized)/<module>/
├── +page.server.ts   # load() — calls Composer.createScoped(event.locals)
├── +page.svelte      # View layer — imports controller.ts, ui/
│
├── 🎯 rpc.ts           # Public API: class with @rpc() → Composer
├── 🎯 model.ts         # Data logic — uses $prisma, may use $permify/rebac
│                         # (server-safe: does NOT import client code)
├── 🎯 model.server.ts  # Server-only data logic (when separate from model.ts)
├── 🎯 controller.ts    # CLIENT-SIDE: RPC client + Svelte stores
├── 🎯 types.ts         # Module interfaces
├── 🎯 constants.ts     # Module enums, config values
├── 🎯 templates.ts     # Form/DTO templates (draftTemplate, etc.)
├── 🎯 utils.ts         # Internal helpers
│
├── ui/               # Components used ONLY in this module
├── <submodule>/      # Route submodule: has +page.*, accessible via URL
├── _<submodule>/     # Logical submodule: no routes, code grouping only
```

### Path Aliases (from svelte.config.js)
| Alias | Resolves to |
|---|---|
| `$lib` | `src/lib` |
| `$prisma` | `src/lib/server/prisma.ts` |
| `$permify` | `src/lib/server/permify` |
| `$logger` | `src/lib/logger/index.ts` |
| `$vault` | `src/lib/server/vault` |
| `$services` | `src/lib/server/services` |
| `$utils` | `src/lib/utilities` |
| `$ui` | `src/lib/ui` |
| `$stores` | `src/lib/stores` |
| `$cache` | `src/lib/server/cache` |
| `$camps` | `src/routes/(authorized)/campaigns` |
| `$bi` | `src/routes/(authorized)/bi` |
| `$cube` | `src/routes/(api)/api/cube` |
| `$datasets` | `src/routes/(authorized)/datasets` |
| `$dashboards` | `src/routes/(authorized)/dashboards` |
| `$reports` | `src/routes/(authorized)/reports` |
| `$files` | `src/routes/(authorized)/services/files` |
| `$screenshots` | `src/routes/(authorized)/screenshots` |
| `$secured` | `src/routes/(api)/api/secured` |
| `$module` | `src/routes/(authorized)/_module` |
| `$root` | project root (`./`) |

---

## 📜 File Contracts (MUST Follow)

| File | Responsibility | Imports From | Must NOT |
|------|----------------|--------------|----------|
| `rpc.ts` | Public API via class with `@rpc()` methods. Composes via `Composer` | `model.ts`/`model.server.ts`, `$permify`(optional), `types.ts` | Direct UI logic |
| `model.ts` | Data logic + CRUD functions. May use `$prisma` and `$permify/rebac` | `$prisma`, `$permify`, `types.ts`, `templates.ts` | Client imports |
| `model.server.ts` | Server-only data logic (when separated from `model.ts`) | `$prisma`, `$permify`, `types.ts` | Client imports |
| `controller.ts` | CLIENT-SIDE: creates RPC client via `@chord-ts/rpc/client`, Svelte stores | `@chord-ts/rpc/client`, `svelte/store`, `./types`, `./rpc` | Server imports |
| `+page.server.ts` | `load()` — scoped composer from `event.locals`, optional model imports | `../rpc` (composer), local `model.ts` | UI, client stores |
| `+page.svelte` | View layer — renders data from load(), uses controller/ui | `./controller`, `./ui/*`, `lib/ui/*` | Server imports |
| `types.ts` | TS interfaces, DTOs | — | Side effects, runtime logic |
| `templates.ts` | DTO/form templates (e.g. draftTemplate) | `types.ts` | DB, I/O |
| `utils.ts` | Pure helper functions | Standard lib only | State, I/O, module-specific logic |

---

## 🔑 The Composer + RPC Pattern

This is the **core mechanism** for all server-client communication:

### rpc.ts — server side
```typescript
import { Composer, depends, rpc } from '@chord-ts/rpc'
import { sveltekitMiddleware } from '@chord-ts/rpc/middlewares/sveltekit'

import { create, getList, update, remove } from './model'
import { check, rebac, throwable } from '$permify'
import type { Form } from './types'

// Client type — inferred for the client-side controller
export type Client = typeof composer

export class Datasets {
  @depends()
  ctx!: {
    user: { id: string; globalRole: string; group: { client: { id: string } } }
  }

  @rpc()
  async list() {
    return getList(this.ctx.user.id, this.ctx.user.group.client.id, this.ctx.user.globalRole)
  }

  @rpc()
  async get(id: string) {
    // authZ via permify
    ...
    return { dataset, draft }
  }

  @rpc()
  async create(form: Form) { ... }
  @rpc()
  async update(form: Form) { ... }
  @rpc()
  async remove(name: string) { ... }
}

export const composer = Composer.init({ Datasets: new Datasets() })
composer.use(sveltekitMiddleware())
```

### +page.server.ts — calling RPC
```typescript
import { composer } from '../rpc'
import { normalizeDatasetFields } from './model'

export async function load(event) {
  const scoped = composer.createScoped(event.locals)

  const dataset = await scoped.Datasets.get(event.params.id)
  const clients = await composer.Datasets.getClients()  // no context needed

  return { dataset, clients }
}
```

### controller.ts — client side
```typescript
import { client } from '@chord-ts/rpc/client'
import type { Client } from './rpc'  // imported from rpc.ts type export

export const rpc = client<Client>({ endpoint: '/datasets' })
// Now client code can call rpc.Datasets.list(), rpc.Datasets.create(), etc.
```

### Key rules:
- **`@depends()`** — auto-injects request-scoped context (user, headers, etc.)
- **`@rpc()`** — marks method as callable remotely
- **`Composer.init({...})`** — aggregates all RPC classes for a module
- **`createScoped(event.locals)`** — creates a context-bound instance for the current request
- **`sveltekitMiddleware()`** — bridges SvelteKit request lifecycle to the Composer
- Methods without `ctx` usage can be called directly on `composer.Class.method()` (no context needed)

---

## 🔐 Authorization — Permify ($permify)

Authorization is handled **inside `rpc.ts` methods**, not in a separate policy file.

### What `$permify` exports

```typescript
// from $lib/server/permify/index.ts
export const client: grpc.Client    // gRPC client to Permify server
export const rebac: ReBAC<Entities, Relations>  // ReBAC DSL instance
export async function check(ctx, ...callbacks)  // runs checks (skipped for ADMIN)
export async function throwable(result, errorMsg) // if result is false → throw 403
export async function expand<T>(ctx, ...checks) // merges partial permission results
```

### Pattern: single permission check
```typescript
import { check, rebac, throwable } from '$permify'

@rpc()
async update(data: Form) {
  await check(this.ctx, () =>
    throwable(
      rebac.can.user(this.ctx.user.id).edit.dataset(data.id),
      `Отсутствуют права на редактирование "${data.id}"`
    )
  )
  // ...proceed
}
```

### Pattern: flexible permissions (expand)
```typescript
import { expand, rebac, throwable } from '$permify'

@rpc()
async permissions(datasetId: string) {
  return await expand(
    this.ctx,
    // Fast local check (e.g. author)
    async () => {
      if (await checkAuthor(this.ctx, datasetId)) {
        return { edit: true, delete: true, share: true }
      }
      return {}
    },
    // Fallback to Permify
    async () => {
      const p = await rebac.what.user(this.ctx.user.id).canDo.dataset(datasetId)
      return p.editor
        ? { edit: true, delete: false, share: false }
        : {}
    }
  )
}
```

### Pattern: share / unshare (tuples)
```typescript
const tuple = rebac.tuple.user(userId).editor.dataset(datasetId)
await rebac.connect(tuple)      // grant permission
await rebac.disconnect(tuple)   // revoke permission
```

### How `check()` and `expand()` work
- **`check(ctx, ...callbacks)`** — if `ctx.user.globalRole === 'ADMIN'`, skips all checks.
  Otherwise runs each callback in sequence; any callback can abort by throwing.
- **`expand<T>(ctx, ...checks)`** — merges results from multiple async checks.
  If result is empty (bad tuple), falls back to `PERMISSIONS_TEMPLATE`.
  If user is ADMIN, all keys become `true`.

---

## 💾 Database — Prisma ($prisma)

```typescript
// $prisma = src/lib/server/prisma.ts
import { PrismaClient } from '$root/prisma/generated/client'
import { PrismaPg } from '@prisma/adapter-pg'

export * from '$root/prisma/generated/client'  // re-exports types, enums

const adapter = new PrismaPg(
  { connectionString: process.env.DATABASE_URL },
  { schema: 'prisma' }
)
export const prisma = new PrismaClient({ adapter })
```

- **Singleton** — one `PrismaClient` instance per process
- **Schema** at `prisma/schema.prisma`, generated client at `$root/prisma/generated/client`
- **Migrations** — after changing `schema.prisma`, run `prisma migrate dev` to auto-generate
  `prisma/migrations/<timestamp>_<name>/migration.sql`. The migration SQL is **fully auto-generated**
  from the schema diff: it contains `CREATE TYPE` for new enums, `CREATE TABLE` for new models,
  `CREATE INDEX`, `ALTER TABLE` with foreign keys, etc. **Do NOT flag migration SQL as an issue** —
  it is the expected output of the Prisma migration workflow. The enum types in the migration
  correspond 1:1 with the enums defined in `schema.prisma`.

### In `model.ts` — direct Prisma usage
```typescript
import { prisma, type Prisma } from '$prisma'

export async function getList(clientId: string, userId: string, globalRole: string) {
  return prisma.dataset.findMany({
    where: { clientId, parentId: null },
    orderBy: { updatedAt: 'desc' },
  })
}

export async function create(form: Form, authorId: string) {
  const data = { ...form, authorId } as Prisma.DatasetUncheckedCreateInput
  return prisma.dataset.create({ data })
}
```

---

## 🔄 Data Flow

```
[Browser]
   ↓ HTTP
[ +page.server.ts ]
   → composer.createScoped(event.locals).ModuleRpc.method()
     ↓ calls
[ rpc.ts ]  (class with @rpc() methods, @depends() context)
   → authZ: check(ctx, throwable(rebac.can.user(id)...))
   → calls
[ model.ts / model.server.ts ]  (plain async functions, direct $prisma)
   → calls
[ $prisma ]  (PrismaClient via @prisma/adapter-pg)
   ↓
[(PostgreSQL)]

[Browser Svelte]
   → controller.ts (creates client via @chord-ts/rpc/client)
     → HTTP POST to /<route>
       → rpc.ts (same classes, different transport)
```

### Critical Flow Rules:
1. **Server → DB**: `+page.server.ts` → Composer → rpc.ts → model.ts → $prisma
2. **Client → Server**: `+page.svelte` → controller.ts RPC client → HTTP → rpc.ts → model.ts → $prisma
3. **AuthZ**: RPC methods are protected by user auth token. Use `$permify` for fine-grained, object-level access control when the domain requires it
4. **Scoping**: Server-side always uses `composer.createScoped(event.locals)` to inject user context
5. **No context needed**: Methods that don't access `this.ctx` can be called directly on `composer`
6. **Errors**: Caught in `hooks.server.ts` or inside `rpc.ts` — never leak stack traces to client

---

## ✅ Review Checklist

### Structure
- [ ] Module uses `rpc.ts` class with `@rpc()` + `@depends()` decorators
- [ ] Composer exported from `rpc.ts` with `Composer.init({...}).use(sveltekitMiddleware())`
- [ ] `+page.server.ts` uses `composer.createScoped(event.locals)` for context-dependent calls
- [ ] Client `controller.ts` uses `@chord-ts/rpc/client` (NOT `@chord-ts/rpc` server-side import)
- [ ] `_<submodule>/` contains NO `+page.*` route files

### Contracts
- [ ] `model.ts` / `model.server.ts` use `$prisma` directly (no repo/ abstraction)
- [ ] `rpc.ts` imports from model, `$permify`, types — NOT from client code
- [ ] `controller.ts` is client-safe: no `lib/server/` imports
- [ ] `+page.server.ts` delegates to Composer, not to direct model calls for authZ-requiring ops
- [ ] `utils.ts` contains ONLY pure functions (no side effects)

### Security
- [ ] Sensitive data is masked before sending to client
- [ ] `hooks.server.ts` logs unhandled errors (no stack traces to client)
- [ ] `rpc.ts` methods are protected by user auth token (SvelteKit session / $app)

> **Note: Permify (`$permify`) authorization inside `rpc.ts` is OPTIONAL.**
> There is no strict role model across all systems. By default, RPC methods are
> protected by the authenticated user token via SvelteKit's session middleware.
> Use `$permify` checks only when fine-grained, object-level access control is
> explicitly required for the domain (e.g. multi-tenant shared objects,
> cross-user editing, public shares). Do NOT treat missing `check()` /
> `throwable()` as a review finding — apply `$permify` case-by-case.

### Performance
- [ ] Heavy computations are NOT in `+page.svelte`
- [ ] `model.ts` uses `$redis` for caching read-heavy operations
- [ ] Component imports in `+page.svelte` are minimal (lazy-load if large)

> **Note on tests**: Tests are optional for developers. Do NOT flag missing
> tests, low coverage, or lack of unit/integration tests as a review issue.
> Tests are a developer's personal choice, not a project requirement.

---

## 🚫 Anti-Patterns (Reject Code With These)

```typescript
// ❌ Client importing server code
import { prisma } from '$prisma'; // In controller.ts → REJECT

// ❌ Direct model calls in +page.server.ts for ops that need authZ
// Instead of:
import { remove } from './model'
const result = await remove(name) // ❌ no permission check
// Use:
import { composer } from '../rpc'
const scoped = composer.createScoped(event.locals)
await scoped.Datasets.remove(name) // ✅ authZ inside rpc.ts

// ❌ Using non-Prisma ORM in model.ts
import { Entity } from 'typeorm'; // → REJECT
import { prisma } from '$prisma'; // ✅

// ❌ Hardcoded permissions
if (user.role === 'admin') { ... } // ❌ Use $permify / rebac check

// ❌ Server @rpc import in controller.ts
import { rpc, depends } from '@chord-ts/rpc'        // → REJECT (server)
import { client } from '@chord-ts/rpc/client'       // ✅ (client)

// ❌ Using index.ts barrel exports — they don't exist in this project
import { Datasets } from './index'  // ❌ doesn't work
import { composer } from './rpc'    // ✅ direct import

// ❌ Bloated utils.ts
// If a utility is used in 2+ modules → move to $utils
```

---

## 🛠️ Generation Templates

### New Module Scaffold
```bash
mkdir -p src/routes/(authorized)/<module_name>/{ui}
touch src/routes/(authorized)/<module_name>/{+page.svelte,+page.server.ts,rpc.ts,model.ts,controller.ts,types.ts,constants.ts,templates.ts}
```

### rpc.ts Template

```typescript
import { Composer, depends, rpc } from '@chord-ts/rpc'
import { sveltekitMiddleware } from '@chord-ts/rpc/middlewares/sveltekit'

import { create, getList, update, remove } from './model'
import type { Form } from './types'

// OPTIONAL: Uncomment when fine-grained access control is needed
// import { check, expand, rebac, throwable } from '$permify'

export type Client = typeof composer

export class ModuleName {
  @depends()
  ctx!: {
    user: {
      id: string
      globalRole: string
      group: { client: { id: string } }
    }
  }

  @rpc()
  async list() {
    return getList(this.ctx.user.id, this.ctx.user.group.client.id, this.ctx.user.globalRole)
  }

  @rpc()
  async get(id: string) {
    // ...fetch with auth
  }

  @rpc()
  async create(form: Form) {
    // ...create with auth if needed
  }

  // OPTIONAL: Permify check — use when object-level access control is required
  // @rpc()
  // async update(data: Form) {
  //   await check(this.ctx, () =>
  //     throwable(
  //       rebac.can.user(this.ctx.user.id).edit.resource(data.id),
  //       `Нет прав на "${data.id}"`
  //     )
  //   )
  //   return update(data)
  // }

  // OPTIONAL: Permify check — use when object-level access control is required
  // @rpc()
  // async remove(id: string) {
  //   await check(this.ctx, () =>
  //     throwable(
  //       rebac.can.user(this.ctx.user.id).delete.resource(id),
  //       `Нет прав на "${id}"`
  //     )
  //   )
  //   return remove(id)
  // }
}

export const composer = Composer.init({ ModuleName: new ModuleName() })
composer.use(sveltekitMiddleware())
```

### +page.server.ts Template
```typescript
import { composer } from '../rpc'
import { someHelper } from './model'

export async function load(event) {
  const scoped = composer.createScoped(event.locals)

  const items = await scoped.ModuleName.list()
  const options = await composer.ModuleName.getOptions() // no context needed

  return { items, options }
}
```

### controller.ts Template
```typescript
import { client } from '@chord-ts/rpc/client'
import { writable, type Writable, type Readable } from 'svelte/store'

import type { Client } from './rpc'

export const rpc = client<Client>({ endpoint: '/<route-path>' })

export const search: Writable<string> = writable('')
```

### model.ts Template
```typescript
import { prisma, type Prisma } from '$prisma'
import { rebac } from '$permify'
import type { Form, Result } from './types'

export async function getList(clientId: string, userId: string, globalRole: string) {
  return prisma.<model>.findMany({
    where: { /* ... */ },
    orderBy: { updatedAt: 'desc' },
  })
}

export async function create(form: Form, authorId: string) {
  const data = { ...form, authorId } as Prisma.<Model>UncheckedCreateInput
  return prisma.<model>.create({ data })
}

export async function update(form: Form) {
  return prisma.<model>.update({
    where: { id: form.id },
    data: { ...form },
  })
}

export async function remove(id: string) {
  return prisma.<model>.delete({ where: { id } })
}
```

---

## 📎 Glossary

| Term | Meaning |
|------|---------|
| **Fractal** | Same structure at every nesting level (module → submodule) |
| **Contract** | Explicit file responsibilities: what it does, imports, avoids |
| **Composer** | Aggregates RPC classes per module; provides `createScoped()` for request context |
| **@rpc()** | Decorator marking a method as remotely callable |
| **@depends()** | Decorator for auto-injecting request-scoped context into a class method |
| **ReBAC** | Relationship-based access control, via Permify |
| **`<submodule>/`** | Route submodule: has `+page.*`, accessible via URL |
| **`_<submodule>/`** | Logical submodule: no routes, code organizing only |
| **model.ts vs model.server.ts** | `model.ts` — shared data logic; `model.server.ts` — explicitly server-only (both use $prisma) |

---

## 🔄 Updating This Skill File

When architecture changes:
1. Edit the relevant section in this file
2. Ensure Composer exports reflect the new RPC classes
3. Verify fractal structure is preserved in new modules
4. Test that generated code follows updated contracts

> 💡 **AI Self-Check**: When uncertain, ask:
> 1. Does this follow the file contract?
> 2. Is authZ handled via `$permify` inside `rpc.ts`?
> 3. Does `+page.server.ts` use `composer.createScoped(event.locals)`?
> 4. Does `controller.ts` use `@chord-ts/rpc/client` (not the server package)?
> 5. Am I respecting server/client boundaries?
> If any answer is "no" → revise before outputting code.

---
*Last updated: 2026-05-25 | Source: Actual project codebase analysis and FDA doc*
