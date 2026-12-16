# Как развернуть lilydeck-mcp

Инструкция для тех, кто ставит сервер себе или поднимает его для команды. Как сервер устроен
и почему, описано в [spec/14-mcp.md](spec/14-mcp.md). Справочник по API, опциям и кодам ошибок
находится в [packages/mcp/README.md](../packages/mcp/README.md).

Есть три способа запуска:

| Способ                   | Для кого                                              | Аутентификация         |
| ------------------------ | ----------------------------------------------------- | ---------------------- |
| stdio, локально          | один человек, клиент сам запускает процесс            | не нужна               |
| HTTP из командной строки | доверенная сеть, отладка                              | нет (`--allow-anonymous`) |
| HTTP из своего скрипта   | несколько пользователей, доступ по сети               | ключи API или OAuth    |

## 0. Требования и сборка

- Node 22.18 или новее (`node --version`). На этой версии скрипты на TypeScript запускаются без сборки.
- pnpm 10 (`corepack enable`).

Пакеты `lilydeck` и `lilydeck-mcp` в npm пока **не опубликованы**, поэтому команда `npx lilydeck-mcp`
из README заработает только после публикации. До неё сервер собирают из репозитория:

```sh
pnpm install
pnpm --filter lilydeck run build
pnpm --filter lilydeck-mcp run build
node packages/mcp/dist/bin.js --version   # 0.1.0
```

Исполняемый файл `packages/mcp/dist/bin.js` работает, пока лежит в репозитории: ядро он берёт из
`node_modules` рабочего пространства.

### Перенос на другую машину

Соберите оба пакета в архивы и установите их рядом:

```sh
(cd packages/core && pnpm pack --pack-destination /tmp/lilydeck)
(cd packages/mcp && pnpm pack --pack-destination /tmp/lilydeck)

# на целевой машине
mkdir lilydeck-server && cd lilydeck-server
npm init -y && npm pkg set type=module
npm install --omit=dev /path/to/lilydeck-0.1.0.tgz /path/to/lilydeck-mcp-0.1.0.tgz
./node_modules/.bin/lilydeck-mcp --version
```

Ставьте оба архива одной командой. `lilydeck-mcp` зависит от `lilydeck@0.1.0`, и npm не будет
искать ядро в реестре, если архив ядра передан вместе с ним.

## 1. Локально по stdio (Claude Code, Claude Desktop)

Клиент сам запускает процесс и общается с ним через стандартные потоки. Сеть не используется.

```sh
mkdir -p ~/lilydeck-files ~/lilydeck-data
```

- `--workspace ~/lilydeck-files`: сюда `deck_export` пишет pptx, отсюда `deck_import` и `asset_add`
  читают файлы. Без этого флага файлы передаются в сообщениях в base64.
- `--data ~/lilydeck-data`: колоды хранятся на диске и переживают перезапуск. Без флага колоды
  живут в памяти до конца процесса. Папка данных не может совпадать с рабочей папкой или лежать
  внутри неё.

**Claude Code:**

```sh
claude mcp add lilydeck -- node /abs/path/presentation/packages/mcp/dist/bin.js \
  --workspace ~/lilydeck-files --data ~/lilydeck-data
```

**Claude Desktop** (`~/Library/Application Support/Claude/claude_desktop_config.json` на macOS):

```json
{
  "mcpServers": {
    "lilydeck": {
      "command": "/abs/path/to/node",
      "args": [
        "/abs/path/presentation/packages/mcp/dist/bin.js",
        "--workspace",
        "/Users/me/lilydeck-files",
        "--data",
        "/Users/me/lilydeck-data"
      ]
    }
  }
}
```

Путь к `node` указывайте полный (`which node`): Desktop не видит `PATH` из nvm или fnm.
После публикации в npm вместо `node .../bin.js` можно писать `npx -y lilydeck-mcp`.

Проверка: в клиенте должно появиться 12 инструментов, от `template_describe` до `asset_add`.
Попросите агента сделать колоду из двух слайдов и выгрузить её; файл `.pptx` появится в
`~/lilydeck-files`.

### Скиллы для агента

Сервер даёт агенту инструменты, а как сделать ими хорошую колоду, описано в скиллах из папки
[skills/](../skills/README.md): план рассказа и текст слотов, диаграммы и таблицы, фон и декор,
правка готовой колоды. Сервер их не раздаёт, их ставят в клиент рядом с записью о сервере.

```sh
mkdir -p ~/.claude/skills && cp -R skills/lilydeck-* ~/.claude/skills/   # Claude Code, все проекты
```

В Claude Desktop каждая папка скилла загружается архивом zip в настройках скиллов. Без скиллов
агент вызывает инструменты верно, но колода получается заметно слабее: заголовки-темы, пустые
слайды, никакого оформления.

## 2. HTTP из командной строки (без аутентификации)

```sh
node packages/mcp/dist/bin.js --transport http --allow-anonymous --port 3000
# lilydeck-mcp: listening on http://127.0.0.1:3000/mcp
```

Командная строка не умеет настраивать аутентификацию, поэтому HTTP запускается только с
`--allow-anonymous`: все вызывающие становятся одним пользователем `anonymous`. Этот режим годится
для отладки и доверенной сети. С `--host`, отличным от loopback, сервер выводит предупреждение;
используйте такой `--host` только в закрытой сети.

Проверка curl:

```sh
curl -s http://127.0.0.1:3000/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
```

В ответе должны быть `serverInfo.name: "lilydeck"` и `instructions`.

## 3. HTTP для команды: свой скрипт с ключами API

Аутентификация, авторизация и хуки задаются кодом. Ниже минимальный скрипт: ключи API, колоды на
диске, публичное имя хоста. Он проверен на установке из раздела «Перенос на другую машину».
Положите его как `server.ts` рядом с `node_modules`:

```ts
import { createHash } from "node:crypto";
import { createLilydeckMcp, type Principal } from "lilydeck-mcp";
import { createFileDeckStore, serveHttp } from "lilydeck-mcp/node";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
};
const digest = (key: string) => createHash("sha256").update(key).digest("hex");

// LILYDECK_API_KEYS=alice=<secret>,bob=<secret>
const principals = new Map<string, Principal>(
  env("LILYDECK_API_KEYS")
    .split(",")
    .map((pair) => pair.split("="))
    .filter(([id, key]) => id && key)
    .map(([id, key]) => [digest(key!), { id: id! }]),
);

const mcp = createLilydeckMcp({
  store: createFileDeckStore(env("LILYDECK_DATA")),
  auth: {
    authenticate: ({ headers }) => {
      const key = headers?.["x-api-key"];
      return key === undefined ? null : (principals.get(digest(key)) ?? null);
    },
  },
});

const server = await serveHttp(mcp, {
  host: "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  allowedHosts: env("LILYDECK_PUBLIC_HOST").split(","),
});
process.stderr.write(`listening on ${server.url}\n`);

const stop = () => void server.close().then(() => process.exit(0));
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
```

```sh
LILYDECK_API_KEYS="alice=$(openssl rand -hex 24)" \
LILYDECK_DATA=/var/lib/lilydeck \
LILYDECK_PUBLIC_HOST=decks.example.com \
node server.ts
```

Что делает скрипт:

- **Кто вызывает.** `authenticate` по заголовку `x-api-key` находит пользователя. Неизвестный ключ
  получает `mcp/unauthenticated`. Ключи в памяти хранятся только в виде хешей.
- **Что можно.** `authorize` не задан, поэтому действует `ownerPolicy()`: колоду видит и меняет
  только её создатель. Чужая колода выглядит так же, как несуществующая.
- **Где колоды.** `createFileDeckStore` хранит колоды на диске. На одну папку данных должен
  приходиться ровно один процесс.
- **Рабочей папки нет, и это сделано намеренно.** Рабочая папка общая для всех пользователей. На
  многопользовательском сервере файлы ходят в base64, а `deck_export` возвращает pptx прямо в ответе
  (до 8 МиБ по умолчанию).
- **Какие хосты.** `allowedHosts` перечисляет публичные имена. Запрос с другим `Host` или `Origin`
  получает `403`. Без `allowedHosts` скрипт не стартует.

Ещё варианты в [packages/mcp/examples/](../packages/mcp/examples): OAuth 2.1 в роли сервера ресурсов
(`http_oauth.ts`), хуки аудита и запретов (`stdio_with_hooks.ts`), своё хранилище (`custom_store.ts`).

### Обратный прокси и TLS

Сервер сам TLS не завершает. Поставьте перед ним прокси и передавайте публичный `Host`.
Пример для nginx:

```nginx
server {
    listen 443 ssl;
    server_name decks.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location /mcp {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;   # без этого Host будет 127.0.0.1 и сервер ответит 403
        client_max_body_size 16m;      # совпадает с maxRequestBytes сервера
        proxy_read_timeout 60s;
    }
}
```

В режиме OAuth добавьте `location /.well-known/` с тем же `proxy_pass`.

### Как процесс службы

Пример unit-файла systemd (`/etc/systemd/system/lilydeck-mcp.service`). Он не проверялся;
поправьте пути и пользователя под себя:

```ini
[Unit]
Description=lilydeck MCP server
After=network.target

[Service]
User=lilydeck
WorkingDirectory=/opt/lilydeck-server
EnvironmentFile=/etc/lilydeck-mcp.env
ExecStart=/usr/bin/node server.ts
Restart=on-failure
MemoryMax=1G

[Install]
WantedBy=multi-user.target
```

В `/etc/lilydeck-mcp.env` (права `600`) задайте `LILYDECK_API_KEYS`, `LILYDECK_DATA` и
`LILYDECK_PUBLIC_HOST`. `MemoryMax` ограничивает разбор крупных pptx: импорт идёт в потоке сервера.

### Подключение клиента

```sh
claude mcp add --transport http lilydeck https://decks.example.com/mcp \
  --header "x-api-key: <secret>"
```

## Ограничения, о которых стоит знать заранее

- **Без сессий и SSE.** Каждый `POST` обрабатывается отдельно и получает один JSON-ответ. Клиенты,
  которым нужен поток уведомлений, работать не будут.
- **Без CORS.** Браузерные клиенты с другого источника отсекаются.
- **Один процесс на папку данных.** Блокировки живут в памяти процесса. Горизонтально сервер не
  масштабируется: несколько реплик над одной папкой не поддерживаются.
- **Курсоры `deck_list` теряются при перезапуске.** Клиент просто запрашивает список заново.
- **Ограничение частоты запросов — задача хоста.** Его делают хуком `beforeTool` или на прокси.
  Если клиентам вы не доверяете, отключите `deck_import` (`disabledTools: ["deck_import"]`) или
  ограничьте процессу память.
- **Сервер не пишет в стандартный вывод.** Журнал идёт в stderr; ищите его в `journalctl` или
  в логах контейнера.
