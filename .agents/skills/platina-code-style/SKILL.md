---
name: code-style
description: Code style guide for TS/Svelte - formatting, naming, imports, component patterns, and architecture best practices. Apply during codegen and review.
---
> **Scope**: Pure code style, formatting, and component guidelines — framework agnostic (optimized for Svelte 4/TS)
> **Framework**: Svelte 4 (stores, `$:`, `export let`) — NOT Svelte 5 Runes
> **Database**: Prisma ORM (see: `prisma/schema.prisma`, `$prisma` alias)
> **Role**: Enforce consistent, maintainable, and readable code
> **Priority**: This file > Project-specific rules > Language defaults
>
> **See also**: `.prettierrc`, `.eslintrc.cjs`, `.lintstagedrc` — style rules here are enforced by these tools

---

## ⚡ Quick Style Reference

```yaml
Formatting:
  indent: 2 spaces (everywhere)
  quotes: single first (''), double only when escaping
  semicolons: never
  trailing_commas: always (in multiline structures)

Naming:
  variables/functions: camelCase
  classes/interfaces/types: CamelCase
  global_constants: UPPER_SNAKE_CASE
  files: snake_case for directories
  components: PascalCase (FileName.svelte)

Imports:
  sort_by: distance (external → internal → local)
  icon_imports: start with Icon, no collection prefix
  grouping: blank line between import groups

Order (inside files):
  1. Imports
  2. Exports
  3. Constants
  4. Variables & Reactivity (stores, $:)
  5. Functions
  6. Hooks / Lifecycle
```

---

## 📐 Formatting Rules

### 🔹 Naming Conventions
| Type | Format | Example |
|------|--------|---------|
| Variables | `camelCase` | `userName`, `isLoading` |
| Functions | `camelCase` | `fetchData()`, `handleClick()` |
| Classes | `CamelCase` | `class UserService {}` |
| Interfaces | `CamelCase` | `interface UserProps {}` |
| Types | `CamelCase` | `type ApiResponse = {}` |
| Global Constants | `UPPER_SNAKE_CASE` | `const MAX_RETRIES = 5` |
| Components | `PascalCase` | `UserProfile.svelte` |
| Directories | `snake_case` | `user_profile/`, `api_helpers/` |
| Route Files | `kebab-case` | `user-profile/+page.svelte` |

---

## 📦 Import Rules

### 🔹 Sort by "Distance" (Far → Near)
```typescript
// 1. External packages
import { writable } from 'svelte/store'
import { format } from 'date-fns'

// 2. Framework / Aliases
import { browser } from '$app/environment'
import { api } from '$lib/api'

// 3. Project modules (by path depth)
import { helper } from '@/utils/helper'
import { config } from '../config'

// 4. Local / Same directory
import { localUtil } from './local-util'
import type { Props } from './types'
```

### 🔹 Icon Imports (Special Rule)
```typescript
// ✅ Start with Icon, uses unplugin-iconify
import IconSearch from '~icons/heroicons-outline/search'
import IconFolder from '~icons/heroicons/folder'
import IconHome from '~icons/material-symbols/home-outline'

// ❌ Don't include collection prefix in variable name
import OutlineIconUser  from '~icons/material-symbols/user-outline'  // Wrong
```

### 🔹 Import Groups
- Separate groups with a blank line
- Type imports grouped with their value counterparts
- Side-effect imports at the bottom of their group

```typescript
import 'normalize.css'  // Side-effect

import { Component } from 'library'
import type { ComponentProps } from 'library'

import { local } from './local'
```

---

## 🧩 File Content Order

### 🔹 Svelte Component (.svelte)
```svelte
<!-- 1. Imports (sorted by distance) -->
<script lang="ts">
  import { writable, derived, type Writable } from 'svelte/store'
  import { onMount } from 'svelte'
  import { page } from '$app/stores'
  import { helper } from './helper'
  import type { Props } from './types'

  // 2. Exports (props)
  export let user: Props
  export let onUpdate: () => void

  // 3. Constants
  const DEFAULT_AVATAR = '/images/default.png'

  // 4. Variables (reactive stores)
  const localState: Writable<string> = writable('')
  const isLoading: Writable<boolean> = writable(false)

  // 5. Reactivity ($: reactive statements)
  $: formattedName = formatName(user.name)
  $: isVisible = $isLoading && user.active

  // 6. Functions
  function handleClick() {
    isLoading.set(true)
    // logic
  }

  // 7. Hooks / Lifecycle
  onMount(() => {
    // init
  })
</script>

<!-- View layer below -->
```

### 🔹 TypeScript Module (.ts)
```typescript
// 1. Imports
// 2. Exports (public API)
// 3. Constants
// 4. Types / Interfaces
// 5. Variables (module-level)
// 6. Functions (exported first, then private)
// 7. Classes / Complex structures last
```

---

## 🧱 Component Guidelines (for lib and reusable!)

### 🔹 Abstract > Concrete
```typescript
// ✅ Abstract base, concrete implementation
// Button/Base.svelte — abstract, configurable
// Button/Primary.svelte — concrete, uses Base via slots

// <Base>
<slot name="icon" />
<slot />  <!-- default content -->
<slot name="after" />

// <Primary>
<Base>
  <svelte:fragment slot="icon">
    <IconStar />
  </svelte:fragment>
  Submit
</Base>
```

### 🔹 Slots > Props for Composition
```svelte
<!-- ✅ Composite via slots -->
<Card>
  <svelte:fragment slot="header">
    <h2><slot name="title" /></h2>
  </svelte:fragment>
  <slot />  <!-- default body -->
</Card>

<!-- ❌ Avoid prop-based composition -->
<Card title="..." body={<CustomContent />} />  // Hard to customize
```

### 🔹 Always Provide Slot Fallbacks
```svelte
<!-- ✅ Fallback content for every named slot -->
<slot name="icon">
  <IconDefault />
</slot>

<slot>
  <p class="default-content">No content provided</p>
</slot>
```

### 🔹 Isolate Logic from View (Controller Pattern)
```typescript
// ✅ controller.ts — logic + reactivity (Svelte stores)
import { writable, type Writable } from 'svelte/store'
import type { UserData } from './types'

export function createUserController(initial: UserData) {
  const form: Writable<UserData> = writable({ ...initial })
  const errors: Writable<Record<string, string>> = writable({})

  function validate() { /* ... */ }
  async function submit() { /* ... */ }

  return { form, errors, validate, submit }
}
```

```svelte
<!-- ✅ +page.svelte — View only -->
<script lang="ts">
  import { createUserController } from './controller'
  const ctrl = createUserController({ name: '' })
</script>

<form on:submit|preventDefault={ctrl.submit}>
  <input bind:value={$ctrl.form.name} />
  {#if $ctrl.errors.name}
    <span class="error">{$ctrl.errors.name}</span>
  {/if}
</form>
```

---

## 🌐 State & Routing Integration

### 🔹 URL as Source of Truth
```
https://domain/<route>?<query>#<hash>
```

| Part | Purpose | Example |
|------|---------|---------|
| `route` | Module / Page identifier | `/dashboard/analytics` |
| `query` | State, filters, search, pagination | `?status=active&sort=desc` |
| `hash` | UI overlays: modals, tooltips, tabs | `#modal=edit-user&tab=permissions` |


### 🔹 Sync Component State with URL
```typescript
// ✅ Controller reads/writes URL using Svelte stores
import { writable } from 'svelte/store'
import { onMount } from 'svelte'
import { browser } from '$app/environment'

export function useFilterSync() {
  const filters = writable({ status: '', search: '' })

  // Init from URL
  onMount(() => {
    const params = new URLSearchParams(window.location.search)
    filters.set({
      status: params.get('status') ?? '',
      search: params.get('search') ?? '',
    })
  })

  // Write to URL on change
  $: {
    const $f = $filters
    const params = new URLSearchParams()
    if ($f.status) params.set('status', $f.status)
    if ($f.search) params.set('search', $f.search)
    if (browser) history.replaceState({}, '', `?${params}`)
  }

  return filters
}
```

---

### 🔹 Directory Naming
```bash
# ✅ snake_case for directories
user_profile/
api_helpers/
date_utils/

# ✅ kebab-case for route files
user-profile/+page.svelte
settings-page/+layout.svelte
```

---

## 🛡️ TypeScript First Philosophy

### 🔹 All Code in `.ts` / `.svelte.ts`
```typescript
// ✅ Every logic file has types
// utils/format.ts — NOT utils/format.js

// ✅ Svelte components use lang="ts"
<script lang="ts">
  export let count: number
</script>
```

### 🔹 Type Coverage > Test Coverage
```typescript
// ✅ Prefer exhaustive types over runtime checks
type Status = 'active' | 'inactive' | 'pending'

function updateStatus(s: Status) { /* ... */ }
// Compiler catches invalid values

// ❌ Avoid string literals without types
function updateStatus(s: string) { /* ... */ }  // Runtime errors possible
```

### 🔹 Backend Types as Source of Truth
```typescript
// ✅ Types generated from Prisma schema
// prisma/schema.prisma → prisma/generated/client
import type { User, Dataset, DatasetStatus } from '$prisma'

// Frontend consumes backend-derived types
import type { User } from '$prisma'
```

---

## 🎨 CSS & Styling

### 🔹 Priority: DaisyUI > Tailwind > Custom CSS
```svelte
<!-- ✅ DaisyUI компоненты — первостепенно -->
<button class="btn btn-primary">Save</button>
<div class="card bg-base-100 shadow-xl">
  <div class="card-body">
    <h2 class="card-title">Title</h2>
    <p>Content</p>
    <div class="card-actions justify-end">
      <button class="btn btn-sm">Action</button>
    </div>
  </div>
</div>

<!-- ✅ Tailwind utility-классы — для тонкой настройки -->
<div class="flex items-center gap-2 p-4 rounded-lg bg-base-200">
  <span class="text-sm font-medium text-base-content">Label</span>
</div>

<!-- ❌ Только Tailwind без DaisyUI, когда есть DaisyUI-альтернатива -->
<button class="bg-blue-600 text-white px-4 py-2 rounded">  <!-- REJECT → btn btn-primary -->
```

### 🔹 Custom CSS — только для нетривиальных случаев
```svelte
<!-- ✅ CSS-классы только когда Tailwind/DaisyUI не покрывают -->
<style>
  .custom-gradient {
    background: linear-gradient(135deg, var(--color-primary), #7c3aed);
  }
  .animate-pulse-subtle {
    animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite;
  }
</style>

<!-- ❌ Scoped CSS для того, что покрывается Tailwind -->
<style>
  .my-box { padding: 16px; border-radius: 8px; }
</style>
<!-- REPLACE → -->
<div class="p-4 rounded-lg">
```

### 🔹 Class Composition
```svelte
<!-- ✅ Tailwind поверх DaisyUI для кастомизации -->
<button class="btn btn-primary w-full max-w-xs">Full Width</button>

<!-- ✅ Динамические классы -->
<button class="btn {error ? 'btn-error' : 'btn-primary'}">
  {error ? 'Retry' : 'Submit'}
</button>

<!-- ⚠️ Не собирайте Tailwind-классы динамически -->
<!-- ❌ class="p-{size}" — Tailwind не видит часть класса -->
<!-- ✅ class={size === 'sm' ? 'p-2' : size === 'lg' ? 'p-6' : 'p-4'} -->
```

### 🔹 Z-Index — Centralized
```typescript
// ✅ $utils/z-index.ts — Z-слой для модальных окон, тултипов и оверлеев
export const Z_INDEX = {
  modal: 1000,
  tooltip: 900,
  overlay: 800,
  dropdown: 700,
  header: 600,
} as const
```

---

## ⚡ Async & Error Handling

### 🔹 Async Functions
```typescript
// ✅ await внутри try/catch с понятным сообщением об ошибке
async function loadUser(id: string) {
  try {
    return await rpc.Users.get(id)
  } catch (e) {
    if ((e as any)?.status === 404) return null
    toast.error('Не удалось загрузить пользователя')
    throw e  // проброс вверх с сохранением stack
  }
}
```

### 🔹 UI Async Pattern
```typescript
// ✅ Паттерн: loading state → success/error toast → cleanup
async function confirmDelete() {
  deleting = true
  await rpc.Datasets.remove($page.data.dataset.name)
    .then(() => {
      toast.success('Датасет успешно удален')
      goto('/datasets')
    })
    .catch((e: Error) => {
      console.error(e.message)
      toast.error('При удалении датасета произошла ошибка')
    })
    .finally(() => {
      deleting = false
      deleteModal.close()
    })
}
```

---

## 📝 Comments & Documentation

### 🔹 JSDoc
```typescript
// ✅ JSDoc для public API (контроллеры, утилиты, экспортированные функции)
/**
 * Форматирует дату в читаемый вид
 * @param date — ISO-строка или Date
 * @returns локализованная строка
 */
export function formatDate(date: string | Date): string { /* ... */ }

// ❌ JSDoc над приватными функциями одного файла
// function privateHelper() { ... }  — читается по коду
```

### 🔹 Inline Comments
```typescript
// ✅ Только для «why», не для «what»
// Permify не поддерживает batch-чеки, поэтому последовательно
if (!await checkPermission()) return

// ✅ TODO / FIXME допустимы
// TODO: добавить валидацию при получении новых полей
// FIXME: временный хак, убрать после миграции API v2

// ❌ Не комментируйте очевидное
// Получаем пользователя из базы
const user = await prisma.user.findUnique(...)  // бессмысленно
```

---

## 📦 Component Decomposition

### 🔹 When to Split
- Компонент > 200 строк → выделить подсекции в `ui/`
- Компонент > 3 props → вынести логику в `controller.ts`
- Используется в 2+ модулях → перенести в `$ui`
- Один файл содержит несколько «сущностей» → разбить на подкомпоненты

### 🔹 Naming Subcomponents
```
module/
├── ModuleComponent.svelte    # основной
├── ui/
│   ├── Header.svelte         # подсекция
│   ├── Footer.svelte         # подсекция
│   └── ActionToolbar.svelte  # подсекция
```

---

## 📝 Commit Messages

### 🔹 Conventional Commits (enforce)
```
<type>(<scope>): <description>

[optional body]

[optional footer(s)]
```

| Type | Purpose | Example |
|------|---------|---------|
| `feat` | New feature | `feat(user): add profile avatar upload` |
| `fix` | Bug fix | `fix(auth): handle expired token redirect` |
| `refactor` | Code change, no behavior change | `refactor(utils): simplify date formatter` |
| `style` | Formatting, no logic change | `style: fix indentation in controller` |
| `docs` | Documentation only | `docs: add component slot guidelines` |
| `test` | Adding/updating tests | `test(policy): add edge cases for RBAC` |
| `chore` | Maintenance, tooling | `chore: update drizzle-kit version` |

### 🔹 Scope Guidelines
- Use module/domain name: `user`, `auth`, `billing`
- Use `*` for cross-cutting changes: `style(*): enforce single quotes`
- Omit scope for trivial/global changes

---

## 🚫 Anti-Patterns (Reject These)


```typescript
// ❌ Semicolons — запрещены в проекте
const x = 5; // REJECT → const x = 5

// ❌ Double quotes (когда нет escaping)
const name = "John"; // REJECT → 'John'

// ❌ any без обоснования
function process(data: any) { /* ... */ } // REJECT — укажите конкретный тип

// ❌ Логика прямо в Svelte-компоненте (кроме вызова контроллера)
<script lang="ts">
  // ❌ бизнес-логика / API-вызовы прямо в компоненте
  async function saveUser() { await api.save(user) }
</script>

// ❌ Prop-based composition
<Card title="..." body={<Comp />} /> // REJECT → используйте slots

// ❌ Непрефиксированные иконочные импорты
import Search from '~icons/...' // REJECT → IconSearch

// ❌ Использование Svelte 5 Runes в Svelte 4-проекте
let count = $state(0); // REJECT → const count = writable(0)
let doubled = $derived(count * 2); // REJECT → $: doubled = $count * 2
let { name } = $props(); // REJECT → export let name

// ❌ Drizzle / TypeORM — проект использует Prisma
import { sql } from 'drizzle-orm'; // REJECT → import { prisma } from '$prisma'

// ❌ Прямые вызовы model.ts в +page.server.ts для операций с authZ
// (это архитектурное правило — см. architecture skill)

// ❌ Раздутый utils.ts
// Если утилита используется в 2+ модулях → вынести в $utils
```


---

## ✅ Review Checklist (Style Only)

### Formatting
- [ ] 2-space indentation throughout
- [ ] Single quotes used (double only when necessary)
- [ ] No semicolons anywhere
- [ ] Trailing commas in multiline objects/arrays

### Naming
- [ ] `camelCase` for variables/functions
- [ ] `CamelCase` for types/interfaces/classes
- [ ] `UPPER_SNAKE_CASE` for module-level constants
- [ ] Component files: `PascalCase.svelte`
- [ ] Directories: `snake_case/`

### Imports
- [ ] Sorted by distance (external → local)
- [ ] Icon imports start with `Icon`, no collection prefix
- [ ] Groups separated by blank lines
- [ ] Type imports alongside value imports

### Components
- [ ] Svelte 4 syntax (`export let`, `$:`, stores) — NOT Svelte 5 Runes
- [ ] Logic isolated in controller / stores
- [ ] Composite components use slots, not props
- [ ] Every named slot has a fallback
- [ ] Z-index values from centralized `Z_INDEX` constant

### CSS & Styling
- [ ] DaisyUI-классы первостепенны (btn, card, modal и т.д.)
- [ ] Tailwind utility-классы для тонкой настройки
- [ ] Custom scoped `<style>` — только для нетривиальных случаев
- [ ] Tailwind-классы не собираются динамически (`p-{size}` ❌)

### Async & Errors
- [ ] await внутри try/catch с понятным сообщением
- [ ] Loading state → success/error toast → cleanup
- [ ] Ошибки не пробрасываются клиенту с внутренними деталями

### TypeScript
- [ ] All logic files are `.ts` (no `.js`)
- [ ] Svelte components use `<script lang="ts">`
- [ ] Types from Prisma schema where possible
- [ ] No `any` without explicit justification

### Comments
- [ ] JSDoc для public API (контроллеры, утилиты)
- [ ] Inline-комментарии — только «why», не «what»

### Commits
- [ ] Message follows Conventional Commits format
- [ ] Scope reflects affected module/domain
- [ ] Description is imperative, concise, lowercase-start

---

## 💡 AI Self-Check Before Output

```
1. Did I use 2-space indent and no semicolons?
2. Are imports sorted by distance, icons prefixed with Icon?
3. Is Svelte 4 syntax used (stores, $:, export let) — NOT Svelte 5?
4. Is styling DaisyUI → Tailwind → CSS priority?
5. Is logic separated from View (controller pattern)?
6. Are composite components using slots with fallbacks?
7. Are new files .ts / lang="ts" in Svelte?
8. Does the commit message follow conventional format?
9. Types from Prisma where applicable?
```

> If any answer is "no" → revise before finalizing output.

---
*Standalone code style skill — use alongside architecture-specific skills*  
*Last updated: 2026-05-25*
