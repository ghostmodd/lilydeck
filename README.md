# lilydeck

Библиотека на TypeScript (MIT): облегчённое JSON-представление презентаций, импорт из pptx, экспорт в pptx, рендер для предпросмотра и операции над колодой. JSON — источник правды, pptx — артефакт экспорта.

Спецификация — в [docs/spec/](docs/spec/README.md), устройство репозитория — в [docs/spec/13-repo.md](docs/spec/13-repo.md).

| Пакет                          | Что это                                               |
| ------------------------------ | ----------------------------------------------------- |
| [packages/core](packages/core) | пакет npm `lilydeck`: ядро                            |
| [packages/mcp](packages/mcp)   | пакет npm `lilydeck-mcp`: MCP-сервер над ядром        |
| [skills](skills)               | скиллы для агента, который работает с `lilydeck-mcp`  |
| [apps/preview](apps/preview)   | приложение предпросмотра на SvelteKit, не публикуется |
| [tools/visual](tools/visual)   | визуальная регрессия: LibreOffice в Docker            |
| [tools/browser](tools/browser) | браузерные тесты ядра в закреплённом Linux-контейнере |

## Требования

- Node.js 22.18 или новее.
- pnpm 10.3.0. Проще всего через corepack: `corepack enable`, версия возьмётся из `packageManager` в [package.json](package.json).
- Chromium от Playwright — для браузерных тестов ядра и e2e-тестов приложения.
- Docker и bash — только для `tools/visual` и `tools/browser`.

## Первый запуск

```sh
pnpm install
pnpm build   # ядро, затем сервер и приложение
pnpm test    # тесты ядра и сервера в Node
```

Сервер и приложение импортируют ядро из его `dist/`, поэтому после правок в `packages/core` ядро нужно пересобрать (`pnpm --filter lilydeck build`). Скрипты `dev`, `typecheck` и `test` у сервера и приложения делают это сами.

## Общие команды

Запускаются из корня репозитория.

| Команда          | Действие                                     |
| ---------------- | -------------------------------------------- |
| `pnpm build`     | сборка всех пакетов                          |
| `pnpm test`      | тесты ядра и сервера в Node                  |
| `pnpm typecheck` | проверка типов во всех пакетах               |
| `pnpm lint`      | ESLint и проверка форматирования Prettier    |
| `pnpm format`    | форматирование Prettier                      |
| `pnpm dev`       | приложение предпросмотра в режиме разработки |
| `pnpm changeset` | запись об изменении для журнала и версии     |

То же, что проверяет CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)), локально:

```sh
pnpm typecheck && pnpm lint && pnpm check:diagnostics && pnpm check:features && pnpm test
```

## packages/core — `lilydeck`

```sh
pnpm --filter lilydeck build          # tsdown → packages/core/dist
pnpm --filter lilydeck typecheck
pnpm test                             # или: pnpm --filter lilydeck test
```

Точки входа: `lilydeck`, `lilydeck/import`, `lilydeck/export`, `lilydeck/render`, `lilydeck/semantic`.

### Тесты

| Команда                       | Что запускает                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm --filter lilydeck test` | все тесты ядра в Node                                                                     |
| `pnpm test:browser`           | изоморфные тесты в Chromium, со сравнением скриншотов рендера                             |
| `pnpm test:browser:linux`     | те же тесты в Docker-образе, как в CI                                                     |
| `pnpm test:fuzz`              | фаззинг; бюджет — секунды на свойство: `FUZZ_SECONDS=600 pnpm test:fuzz` (по умолчанию 5) |

Перед первым `pnpm test:browser` установите браузер:

```sh
pnpm --filter lilydeck exec playwright install chromium
```

Эталонные скриншоты лежат в `packages/core/test/browser/__screenshots__/`. Для macOS они делаются вручную, для Linux — только через `pnpm test:browser:update-linux` (подробнее — [tools/browser/README.md](tools/browser/README.md)).

### Проверки и генерация

| Команда                      | Действие                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm check:features`        | полнота фич по [контракту расширения](docs/spec/09-extensibility.md)                                   |
| `pnpm check:diagnostics`     | сверка кодов диагностик с реестром [10-diagnostics.md](docs/spec/10-diagnostics.md)                    |
| `pnpm gen:schema`            | JSON Schema из схем Zod в `packages/core/schema/`; результат коммитится, CI проверяет, что он актуален |
| `pnpm visual:cases`          | экспорт эталонных колод фич в `tools/visual/cases/*.pptx`                                              |
| `pnpm unpack <pptx> [папка]` | импорт pptx в `<папка>/deck.json` и `<папка>/assets/<id>.<ext>`; пути — от корня репозитория           |

## packages/mcp — `lilydeck-mcp`

MCP-сервер над ядром. Полная документация — [packages/mcp/README.md](packages/mcp/README.md), спецификация — [docs/spec/14-mcp.md](docs/spec/14-mcp.md).

```sh
pnpm --filter lilydeck-mcp build      # собирает только сервер; ядро должно быть собрано
pnpm --filter lilydeck-mcp test       # пересобирает ядро и гоняет тесты через настоящий MCP-клиент
pnpm --filter lilydeck-mcp typecheck
```

### Запуск из репозитория

Пакет ещё не опубликован, поэтому вместо `npx lilydeck-mcp` запускайте собранный файл:

```sh
pnpm build
mkdir -p ~/lilydeck-files ~/lilydeck-data

# stdio (по умолчанию)
node packages/mcp/dist/bin.js --workspace ~/lilydeck-files --data ~/lilydeck-data

# HTTP на 127.0.0.1:3000, без аутентификации
node packages/mcp/dist/bin.js --transport http --allow-anonymous --workspace ~/lilydeck-files
```

- `--workspace` — папка для экспорта pptx и для файлов в аргументах `deck_import` и `asset_add`. Значения по умолчанию нет; без неё файлы передаются только внутри сообщений.
- `--data` — хранилище колод на диске. Без него колоды живут в памяти до конца процесса. Папка должна существовать и не может совпадать с `--workspace` или лежать внутри неё.
- Для HTTP обязателен `--allow-anonymous`: из командной строки аутентификация не настраивается, для неё сервер встраивается кодом (примеры в [packages/mcp/examples/](packages/mcp/examples)).
- Журнал пишется в stderr, stdout занят протоколом.
- Все параметры: `node packages/mcp/dist/bin.js --help`.

### Подключение к Claude Code

```sh
claude mcp add lilydeck -- node "$PWD/packages/mcp/dist/bin.js" --workspace ~/lilydeck-files
```

Для клиентов с конфигом `mcpServers` (Claude Desktop, `.mcp.json`):

```json
{
  "mcpServers": {
    "lilydeck": {
      "command": "node",
      "args": [
        "/абсолютный/путь/к/репозиторию/packages/mcp/dist/bin.js",
        "--workspace",
        "/Users/me/lilydeck-files"
      ]
    }
  }
}
```

После правок в ядре или сервере выполните `pnpm build` и перезапустите клиент.

Перенос на другую машину, HTTP с ключами API за обратным прокси, служба systemd — в [docs/mcp-deploy.md](docs/mcp-deploy.md).

## apps/preview — приложение предпросмотра

Статическое приложение на SvelteKit и Svelte 5: вся обработка в браузере, сервера нет. Описание — [docs/spec/12-preview-app.md](docs/spec/12-preview-app.md).

```sh
pnpm dev                              # собирает ядро и запускает vite dev на http://localhost:5173
pnpm --filter preview build           # статическая сборка в apps/preview/dist
pnpm --filter preview preview         # раздача сборки, http://localhost:4173
pnpm --filter preview typecheck       # svelte-check без предупреждений и типы e2e
```

### E2E-тесты

```sh
pnpm --filter preview exec playwright install chromium   # один раз
pnpm --filter lilydeck build                             # приложение берёт ядро из dist
pnpm --filter preview test:e2e                           # сборка, vite preview на :4173, Playwright
```

## tools/visual — визуальная регрессия

Превращает pptx в PNG слайдов через LibreOffice в Docker и сравнивает с эталонами из `tools/visual/baseline/`. Нужны только Docker и bash. Первая сборка образа занимает несколько минут; на Apple Silicon образ `linux/amd64` работает в эмуляции и медленнее.

```sh
pnpm visual:cases                                     # обновить кейсы из эталонных колод ядра
pnpm test:visual                                      # сравнить с эталонами
bash tools/visual/run.sh snapshot in.pptx out_dir     # PNG слайдов одного файла
bash tools/visual/run.sh update                       # перезаписать эталоны
```

Отличия остаются в `tools/visual/out/<кейс>/diff-<N>.png`. Эталоны обновляются только командой `update` и только после просмотра диффа. Подробнее — [tools/visual/README.md](tools/visual/README.md).

## tools/browser — браузерные тесты в контейнере

Те же браузерные тесты ядра, что `pnpm test:browser`, но в закреплённом Linux-образе, где сделаны эталоны `*-linux.png`. Так их запускает CI.

```sh
pnpm test:browser:linux          # прогон
pnpm test:browser:update-linux   # перегенерировать Linux-эталоны; просмотреть и закоммитить
```

Подробнее — [tools/browser/README.md](tools/browser/README.md).
