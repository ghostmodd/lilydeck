# 13. Репозиторий

## Назначение

Этот файл задаёт устройство монорепозитория, точки входа пакета, правила зависимостей между модулями и набор инструментов.

## Структура

```
packages/
  core/                       — пакет npm `lilideck`
    src/
      index.ts                — точка входа `lilideck`
      schema/                 — схемы Zod общих типов: колода, слайд, текст, цвет
      features/
        index.ts              — реестр схем, проекций outline и мест с текстом
        shape/  image/  table/  chart/
                              — schema.ts, import.ts, export.ts, render.ts, outline.ts, fixtures/
      assets/                 — ворота, обходчики PNG, JPEG, GIF, хранилище в памяти
      diagnostics/            — Result, Diagnostic, реестр кодов
      internal/
        zip/                  — чтение по центральному каталогу, запись
        xml/                  — модель узла, чтение через sax, писатель
        inline_markdown/      — разбор и сериализация
        units.ts              — пересчёт единиц
        crc32.ts  macrotask.ts
      validate.ts  normalize.ts  outline.ts  texts.ts  create_deck.ts
      import/                 — точка входа `lilideck/import`
      export/                 — точка входа `lilideck/export`
      render/                 — точка входа `lilideck/render`
      semantic/               — точка входа `lilideck/semantic`
    schema/                   — сгенерированные JSON Schema
  mcp/                        — пакет npm `lilideck-mcp`, см. [14-mcp.md](14-mcp.md)
    src/
      index.ts                — точка входа `lilideck-mcp`
      create_mcp.ts           — `createLilideckMcp`: параметры, общее состояние, сервер протокола
      errors.ts  limits.ts  options.ts  types.ts  instructions.ts
      pipeline/               — конвейер вызова: аутентификация, авторизация, хуки, исход
      tools/                  — по файлу на инструмент и реестр
      stores/                 — хранилище колод в памяти, обёртка с проверкой ответов, блокировки, политика владельца
      http/                   — точка входа `lilideck-mcp/http`
      node/                   — точка входа `lilideck-mcp/node`: диск, stdio, сервер HTTP, командная строка
apps/
  preview/                    — приложение предпросмотра, не публикуется
tools/
  visual/                     — обвязка LibreOffice в Docker, не публикуется
  skill_trials/               — пробные прогоны агента со скиллами: вызов инструмента собранного сервера и лист слайдов колоды
skills/                       — скиллы для агента, который работает с `lilideck-mcp`, см. [14-mcp.md](14-mcp.md#скиллы-для-агента)
docs/
  spec/                       — эта спецификация
```

Имена папок — в `snake_case`; исключение — папки скиллов в `skills/`, их имена задаёт формат скиллов. Весь код — на TypeScript, файлов `.js` в исходниках нет.

## Точки входа

Один пакет `lilideck`; лишний код отсекается точками входа. Связь версии пакета с версией формата задана в [09-extensibility.md](09-extensibility.md#развитие-формата): до 1.0 они совпадают, после 1.0 независимы.

| Точка входа | Что экспортирует | Зависимости времени выполнения |
|---|---|---|
| `lilideck` | типы и схемы, `validate`, `normalize`, `createDeck`, `outline`, `texts`, `createMemoryAssetStore`, ворота `admitAsset` и сверка `compareAssetRef` для хранилищ хоста, типы диагностик | `zod` |
| `lilideck/import` | `importPptx` | `zod`, `fflate`, `sax` |
| `lilideck/export` | `exportPptx` | `zod`, `fflate` |
| `lilideck/render` | `renderSlide` | `zod` |
| `lilideck/semantic` | `apply`, `validateTemplate`, `defaultTemplate`, типы операций и шаблона, `TextMeasurer` | `zod` |
| `lilideck/schema/*.json` | JSON Schema: `deck-1.0.json`, `ops-1.0.json`, `template-1.0.json` | нет |

Каждая точка входа экспортирует и типы своих параметров и результатов: `ImportOptions`, `ImportLimits`, `ExportOptions`, `RenderOptions`, `AssetGateOptions` и так далее.

Пакет — только ESM. В `package.json`: `"type": "module"`, `"sideEffects": false`, карта `exports` с типами для каждой точки входа, `"engines": { "node": ">=22" }`.

MCP-сервер — второй пакет, `lilideck-mcp`, с точками входа `lilideck-mcp`, `lilideck-mcp/http`, `lilideck-mcp/node` и исполняемым файлом. Их состав задан в [14-mcp.md](14-mcp.md#пакет-и-точки-входа). Пакет устроен так же: только ESM, отдельный файл и файл типов на точку входа. Версия у него своя; от ядра он зависит точной версией, потому что до 1.0 формат между выпусками ядра несовместим.

## Правила зависимостей

| Модуль | Может импортировать |
|---|---|
| корень: `schema/`, `diagnostics/`, `assets/`, `internal/inline_markdown`, `internal/units.ts`, `internal/ooxml/`, `internal/text/`, `internal/crc32.ts`, `internal/macrotask.ts`, `features/*/schema.ts`, `features/*/outline.ts`, `validate.ts`, `normalize.ts`, `outline.ts`, `texts.ts`, `create_deck.ts` | только модули корня |
| `import/` | корень, `internal/zip`, `internal/xml`, `features/*/import.ts` |
| `export/` | корень, `internal/zip`, `internal/xml`, `features/*/export.ts` |
| `render/` | корень, `features/*/render.ts` |
| `semantic/` | корень |

- `import/`, `export/`, `render/` и `semantic/` не импортируют друг друга.
- Части одной фичи не импортируют друг друга, кроме `schema.ts`.
- Части фич берут общий код своей точки входа только через её `contract.ts`: `features/*/export.ts` — из `export/` только `contract.ts` (он реэкспортирует писатель DrawingML), `features/*/render.ts` — из `render/` только `contract.ts` и `read.ts`.
- `apps/*` импортируют только публичные точки входа пакета `lilideck`; правило проверяется и в `.ts`, и в `.svelte` (парсер `svelte-eslint-parser`).
- `fflate` импортируется только из `internal/zip`, `sax` — только из `internal/xml`. Так библиотеку можно заменить, не трогая остальной код.
- Из `fflate` используются только потоки deflate и inflate. Функции `unzip`, `unzipSync`, `zip`, `zipSync` запрещены, см. [08-security.md](08-security.md#цепочка-поставки).
- Правила проверяет линтер; нарушение проваливает CI.

Правила пакета `packages/mcp`:

| Модуль | Может импортировать |
|---|---|
| `src/**`, кроме `http/` и `node/` | публичные точки входа `lilideck`, корень `@modelcontextprotocol/server`, `zod`, модули пакета вне `http/` и `node/` |
| `src/http/` | то же |
| `src/node/` | то же, `src/http/`, `@modelcontextprotocol/server/stdio`, модули Node |

- Ядро импортируется только по имени пакета. Относительный путь в `packages/core` и внутренние модули ядра запрещены.
- Модули Node и глобальные объекты `Buffer` и `process` разрешены только в `src/node/`.
- `@modelcontextprotocol/client` — зависимость тестов; из `src/` он не импортируется.

## Изоморфность

- В `packages/core/src` запрещены импорты модулей Node (`node:*`, `fs`, `path`, `buffer`, `stream` и другие) и глобальные объекты `Buffer` и `process`. Проверяет линтер.
- Двоичные данные — только `Uint8Array`. Хеш — через Web Crypto. Текст — через `TextEncoder` и `TextDecoder`.
- Поддерживаются Node 22 и новее, две последние версии Chrome, Firefox и Safari, Web Workers.
- `sax` распространяется как модуль CommonJS с необязательной зависимостью от потоков Node. Сборка ДОЛЖНА включать его в пакет так, чтобы точка входа `lilideck/import` работала в браузере без полифилов; это проверяется тестом в браузере на собранном пакете.

## Зависимости

| Пакет | Назначение | Версия |
|---|---|---|
| `zod` | схемы, проверка, генерация JSON Schema | Zod 4, точная версия |
| `fflate` | поток deflate при чтении и записи zip | точная версия не ниже 0.8.3 |
| `sax` | чтение XML | точная версия, на 3 декабря 2026 последняя — 1.6.1 |

Версии зависимостей времени выполнения записываются в `package.json` без диапазонов. Новая зависимость времени выполнения добавляется только решением, записанным в [decisions.md](decisions.md).

Зависимости времени выполнения пакета `lilideck-mcp`:

| Пакет | Назначение | Версия |
|---|---|---|
| `lilideck` | ядро | точная |
| `@modelcontextprotocol/server` | протокол: сервер, транспорты, помощники OAuth | точная, 2.4.0 (решение M2) |
| `zod` | схемы аргументов и результатов инструментов | та же точная версия, что у ядра |

## Инструменты

| Задача | Инструмент |
|---|---|
| рабочие пространства | pnpm |
| язык | TypeScript в строгом режиме, включая `noUncheckedIndexedAccess` и `exactOptionalPropertyTypes` |
| тесты | Vitest, включая браузерный режим |
| сборка ядра | tsdown: отдельный файл и файл типов на каждую точку входа |
| линтер и форматирование | ESLint и Prettier |
| версии и журнал изменений | changesets |
| CI | GitHub Actions |
| приложение | SvelteKit, Svelte 5 |

### Команды

| Команда | Действие |
|---|---|
| `pnpm build` | сборка ядра, сервера и приложения |
| `pnpm test` | тесты ядра и сервера в Node |
| `pnpm test:browser` | тесты в браузере |
| `pnpm test:visual` | визуальная регрессия в Docker |
| `pnpm test:fuzz` | фаззинг; бюджет времени задаётся параметром |
| `pnpm lint` | линтер и проверка форматирования |
| `pnpm typecheck` | проверка типов |
| `pnpm check:features` | полнота фич, см. [09-extensibility.md](09-extensibility.md#проверка-полноты) |
| `pnpm check:diagnostics` | сверка реестра кодов с [10-diagnostics.md](10-diagnostics.md) |
| `pnpm gen:schema` | генерация JSON Schema из схем Zod |
| `pnpm dev` | запуск приложения предпросмотра |

Сгенерированные JSON Schema хранятся в репозитории. CI проваливается, если повторная генерация даёт отличие.

## Соглашения по коду

- Идентификаторы, комментарии, сообщения коммитов и тексты диагностик — на английском.
- Публичные функции ядра — чистые или явно асинхронные; глобального изменяемого состояния нет.
- Публичные функции не бросают исключений из-за входных данных, см. [10-diagnostics.md](10-diagnostics.md#правила).
- Типы выводятся из схем Zod; рукописный тип, дублирующий схему, не заводится.
- Каждое изменение формата или публичного API сопровождается записью changeset и, если нужно, правкой спецификации в том же запросе на слияние.

## Критерии приёмки

- `pnpm install && pnpm build && pnpm test` проходит на чистой копии репозитория.
- Собранный пакет импортируется в Node 22 и в браузере через каждую точку входа.
- Сборка, использующая только `lilideck`, не содержит кода `fflate` и `sax`.
- Линтер отклоняет импорт модуля Node в ядре и импорт между точками входа.
- Повторная генерация JSON Schema не меняет файлов в репозитории.
