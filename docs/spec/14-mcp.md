# 14. MCP-сервер

## Назначение

`lilideck-mcp` — сервер Model Context Protocol над ядром. Он даёт агенту инструменты: создать колоду, применить операции, прочитать outline, посмотреть слайд, импортировать и экспортировать файл. Хост настраивает сервер обратными вызовами: кто вызывает, что ему разрешено, что происходит до и после каждого вызова, где лежат колоды и файлы.

Четыре принципа:

- **Тонкая обёртка.** Правила формата живут в ядре. Сервер не повторяет его проверок и не меняет его диагностик: агент получает те же коды и пути, что и вызывающий код библиотеки.
- **Сервер — хост ядра.** Состояние, файлы и транспорт принадлежат серверу. Ядро по-прежнему не обращается к сети и файловой системе ([08-security.md](08-security.md)).
- **Аргументы инструментов — недоверенный вход.** Агент мог прочитать инструкции в чужих данных. Сервер проверяет аргументы строго и ограничивает то, до чего агент может дотянуться.
- **Политика — в коде хоста, отказ — по умолчанию.** Сервер не знает, как устроены пользователи и права хоста. Он вызывает обратные вызовы в заданных местах, проверяет их ответы и закрывается при любом сбое или непонятном ответе.

## Пакет и точки входа

Сервер — отдельный пакет npm `lilideck-mcp` в `packages/mcp`. Ядро не получает ни новых зависимостей, ни кода, знающего о протоколе.

| Точка входа | Что экспортирует | Среда |
|---|---|---|
| `lilideck-mcp` | `createLilideckMcp`, `createMemoryDeckStore`, `ToolError`, `ownerPolicy`, реестры `TOOL_NAMES` и `MCP_ERROR_CODES`, значения лимитов по умолчанию `DEFAULT_MCP_LIMITS`, типы параметров, обратных вызовов и результатов | изоморфна |
| `lilideck-mcp/http` | `createHttpHandler`; типы и ошибки OAuth из SDK, нужные верификатору хоста: `AuthInfo`, `OAuthTokenVerifier`, `AuthMetadataOptions`, `OAuthError`, `OAuthErrorCode` | любая среда с Fetch API |
| `lilideck-mcp/node` | `createFileDeckStore`, `createFileWorkspace`, `serveStdio`, `serveHttp`, `createNodeListener`, `runCli` и тип его параметра `CliIo` | Node 22 и новее |

Исполняемый файл `lilideck-mcp` запускает `runCli(argv?, io?)`. `CliIo` — потоки вывода и сигнал остановки; функция возвращает код выхода и не завершает процесс сама.

Зависимости времени выполнения: `lilideck`, `@modelcontextprotocol/server` и `zod` той же точной версии, что у ядра. Версии записываются без диапазонов (решение M2 в [decisions.md](decisions.md)).

Точки входа `lilideck-mcp` и `lilideck-mcp/http` не импортируют модули Node и не используют `Buffer` и `process`; проверяет линтер. Пакет использует ядро только через его публичные точки входа.

Сервер обслуживает обе эпохи протокола: ревизии до 2025-11-25 включительно и ревизию 2026-07-28. Сессий протокола он не ведёт ни в одной.

## Модель состояния

Сервер хранит колоды сам: инструменты принимают идентификатор колоды, а не её JSON. Так агент не пересылает документ в каждом вызове и читает его через outline.

```ts
/** Образец: ^[A-Za-z0-9_-]{1,64}$ */
type DeckId = string;

interface DeckMeta {
  title?: string;
  /** Имя шаблона, выбранного при создании. */
  template?: string;
  /** Principal.id создателя. */
  owner: string;
  /** Дата и время ISO 8601 с Z. Время ставит хранилище. */
  createdAt: string;
  updatedAt: string;
}

interface DeckRecord {
  id: DeckId;
  /** Целое с 1; растёт на 1 при каждом изменении колоды. */
  revision: number;
  deck: Deck;
  meta: DeckMeta;
}

interface DeckSummary {
  id: DeckId;
  revision: number;
  meta: DeckMeta;
  slideCount: number;
}
```

- Колода в записи всегда валидна и в нормальной форме: в хранилище попадает только результат `createDeck`, `apply`, `importPptx` и `unpackBundle`.
- Название, владелец и выбранный шаблон лежат в записи, а не в canonical: формат колоды сервер не расширяет.
- Байты ассетов колоды лежат в том же хранилище рядом с записью. Каталог ассетов колоды шире манифеста: в нём есть и картинки, на которые ещё никто не ссылается.
- Ревизия — основа оптимистичной блокировки. Изменение, не поменявшее колоду, ревизию не увеличивает и в хранилище не пишется.
- **Шаблон колоды** — это имя, первое заданное из трёх: `deck.template`, `meta.template`, шаблон сервера по умолчанию. С шаблоном этого имени сервер вызывает `apply`, и это имя инструменты возвращают в поле `template`. Если шаблона с таким именем на сервере нет, `apply` вызывается без шаблона, и семантические операции получают от ядра `op/template-required`.

## Создание сервера

```ts
function createLilideckMcp(options?: LilideckMcpOptions): LilideckMcp;

interface LilideckMcp {
  /** Новый сервер протокола, привязанный к этому экземпляру. Подключается ровно к одному транспорту. */
  createServer(connection?: { transport?: string }): Server;
}

interface LilideckMcpOptions {
  /** Имя и версия сервера для клиента. По умолчанию "lilideck" и версия пакета. */
  name?: string;
  version?: string;
  /** По умолчанию хранилище в памяти. */
  store?: DeckStore;
  /** По умолчанию рабочей области нет. */
  workspace?: Workspace;
  /** По умолчанию [defaultTemplate]. Имена уникальны. */
  templates?: readonly Template[];
  /** Имя шаблона для колод без указанного. По умолчанию первый из templates. */
  defaultTemplate?: string;
  auth?: { authenticate?: Authenticate; authorize?: Authorize };
  hooks?: Hooks;
  limits?: Partial<McpLimits>;
  /** Инструменты, которые сервер не объявляет и не выполняет. */
  disabledTools?: readonly ToolName[];
  /** Передаются ядру как есть. */
  assetGate?: AssetGateOptions;
  importLimits?: Partial<ImportLimits>;
  measurer?: TextMeasurer;
  /** Адрес картинки в HTML из slide_render. Без него картинки рисуются заглушками. */
  assetUrl?: (asset: { deckId: DeckId; id: AssetId; meta: AssetMeta }, context: CallContext) => Awaitable<string | undefined>;
  logger?: Logger;
}

interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}
```

- `Server` — низкоуровневый сервер SDK. Один экземпляр `LilideckMcp` держит общее состояние: хранилища, блокировки, настройки. Серверов протокола из него создаётся сколько угодно: один на соединение stdio, по одному на запрос HTTP.
- Параметры проверяются строго до любой работы, как в ядре ([10](10-diagnostics.md#правила)): не объект — `TypeError`; неизвестный ключ, неверный тип, невалидный шаблон, повтор имени шаблона, неизвестное имя в `defaultTemplate` или `disabledTools`, недопустимый лимит — `TypeError` со списком нарушений. `createLilideckMcp` — функция без `Result`.
- Пустой список `templates` — `TypeError`. Шаблон, который ссылается на ассеты (фон-картинка макета, картинка в декоре), отклоняется с `TypeError`: серверу неоткуда взять их байты.
- `assetGate` и `importLimits` проверяются при создании теми же правилами, что в ядре, а не при первом вызове.
- `createServer` проверяет свой параметр так же строго: неизвестный ключ и пустой `transport` — `TypeError`.
- `logger` по умолчанию пишет уровень `error` в `console.error`, остальные уровни молчат: `errorId` из ответа агенту всегда можно найти в журнале. Сервер НЕ ДОЛЖЕН писать в стандартный вывод: при транспорте stdio он занят протоколом.
- Экземпляр `LilideckMcp` заморожен. Слой HTTP узнаёт настройки экземпляра по самому объекту, а не по его полям: объект, не созданный `createLilideckMcp`, он не принимает.
- **Вызов обратных вызовов.** Методы `auth`, `hooks`, хранилища, рабочей области и журнала вызываются как методы того объекта, в котором их передал хост: `this` внутри — этот объект. Объекты `auth` и `hooks` поэтому могут быть экземплярами классов. Правило «неизвестный ключ — ошибка» действует для них, только когда это простые объекты; у экземпляра класса собственные поля не проверяются. Внутренние объекты сервера обратным вызовам не достаются ни через `this`, ни через аргументы. Методы `auth` и `hooks` сервер читает один раз при создании: метод, присвоенный объекту хоста позже, не действует, а геттер не может ответить по-разному проверке и вызову.
- Сервер объявляет одну возможность — `tools`, без уведомлений об изменении списка. Поле `instructions` — короткий текст на английском: порядок работы (`template_describe`, `deck_create`, `deck_apply`, `deck_outline`, `deck_export`), атомарность пакета, чтение диагностик по коду и пути, подмножество Markdown в слотах, доступны ли ссылки на файлы, предупреждение о чужом тексте в импортированных колодах.

## Инструменты

### Общие правила

- Имена инструментов — `snake_case`, сначала объект, затем действие. Имена аргументов и полей результата — `camelCase`, как в словаре ядра: операции и outline приходят и уходят без переименований.
- У каждого инструмента есть `title`, описание на английском, схема входа и аннотации `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`. `openWorldHint` везде `false`: сервер не обращается к внешнему миру.
- Схема входа — объект без объединений на верхнем уровне; неизвестный ключ верхнего уровня — ошибка. Схемы публикуются в `tools/list` как JSON Schema 2020-12.
- Опубликованные схемы читают валидаторы на разных языках, поэтому в них нет конструкций, которые понимает не каждый: классов Unicode в образцах (`\p{…}`) и границ безопасного целого у целых чисел. Сервер проверяет эти правила сам.
- Успешный результат — объект. Он уходит дважды: в `structuredContent` и сериализованным в текстовом блоке `content`; у инструмента объявлена `outputSchema`. В ней строг верхний уровень, а вложенные документы ядра (слайд, outline слайда, диагностика, шаблон, схема) описаны как открытые объекты: их форму задаёт ядро. Исключение — `slide_render`: у него нет `outputSchema`, а `content` несёт HTML.
- Ошибка — результат с `isError: true`, а не ошибка протокола: так агент может её прочитать и исправиться. Форма — в разделе [«Ошибки»](#ошибки). Ошибкой протокола остаются вызов неизвестного или отключённого инструмента и отказ в аутентификации запроса `tools/list`.
- Диагностики ядра возвращаются в поле `diagnostics` как есть, за одним исключением: диагностика `import/internal-error` агенту не отдаётся, вызов завершается `mcp/internal`. Если диагностик больше `maxDiagnostics`, остаются первые по порядку «ошибки, предупреждения, сведения» с сохранением исходного порядка внутри уровня, а в `diagnosticsOmitted` — число отброшенных.
- Длина текстового блока результата не больше `maxResultChars`. У результата с ошибкой ради этого сокращается список `diagnostics`, затем отбрасывается `data`, затем обрезается сообщение. Строковые аргументы ограничены по длине, чтобы ошибка не разрасталась за счёт возвращённого в ней значения: имя шаблона — как метка ядра. Читающий инструмент, чей результат не помещается, возвращает `mcp/limit-exceeded` либо укорачивает страницу, если она у него есть. Инструмент, изменивший состояние, из-за размера не отказывает никогда: он сокращает списки результата с конца в порядке `slides`, `diagnostics`, `created`, `removedSlides` и записывает число отброшенного в поля `…Omitted`.
- Описания инструментов коротки и говорят три вещи: когда вызывать, что вернётся, что делать дальше. Описания и инструкции сервера зависят от его настроек: они не называют отключённых инструментов и не обещают того, что без них недоступно (экспорт, импорт, загрузка картинок), а у `deck_import`, `asset_add` и `deck_export` говорят о том способе передачи файлов, который на этом сервере работает — ссылки рабочей области или `base64` и встроенный файл. Без рабочей области опубликованные схемы `deck_import` и `asset_add` не объявляют аргумент `file`; вызов с ним по-прежнему получает `mcp/unsupported`.
- Описание `deck_apply` содержит шпаргалку по девяти операциям и значениям слотов с одним буквальным примером операции, говорит, что `slots` — объект с ключами-именами слотов, что позиции отсчитываются с нуля и что пути диагностик отсчитываются от массива `ops`. Описание `deck_create` содержит список макетов шаблона по умолчанию в виде `имя (слот*, слот)`, где `*` — обязательный слот; если список длиннее 2000 символов, вместо него стоит отсылка к `template_describe`.

### Список

| Инструмент | Действие (`Action`) | Только чтение | Разрушающий | Идемпотентный |
|---|---|---|---|---|
| `template_describe` | `info:read` | да | — | да |
| `schema_get` | `info:read` | да | — | да |
| `deck_create` | `deck:create` | нет | нет | нет |
| `deck_list` | `deck:list` | да | — | да |
| `deck_outline` | `deck:read` | да | — | да |
| `deck_apply` | `deck:write` | нет | да | нет |
| `deck_delete` | `deck:delete` | нет | да | да |
| `deck_import` | `deck:create` | нет | нет | нет |
| `deck_export` | `deck:export` | нет | да | да |
| `slide_get` | `deck:read` | да | — | да |
| `slide_render` | `deck:read` | да | — | да |
| `asset_add` | `deck:write` | нет | нет | да |

`deck_export` помечен разрушающим, потому что с `overwrite` заменяет файл в рабочей области.

### `template_describe`

Что агент может построить: макеты и слоты.

```ts
interface Input { template?: string }

interface Output {
  templates: {
    name: string;
    size: Size;
    layouts: {
      name: string;
      description: string;
      slots: {
        name: string;
        kind: string;
        required: boolean;
        description: string;
        /** Рамка слота: по ней агент судит о пропорциях картинки. */
        frame: { x: number; y: number; w: number; h: number };
        /** Только у текстовых слотов, если заданы в шаблоне. */
        role?: "title" | "body";
        list?: "bullet" | "number";
      }[];
    }[];
  }[];
}
```

Без `template` возвращаются все шаблоны сервера. Неизвестное имя — `mcp/template-not-found`.

### `schema_get`

JSON Schema документов ядра — для агента, которому нужны канонические операции.

```ts
interface Input { name: "ops" | "deck" | "template" }
interface Output { name: string; formatVersion: string; schema: Record<string, unknown> }
```

Схемы берутся из пакета ядра (`lilideck/schema/*.json`) и вшиваются в сборку.

### `deck_create`

```ts
interface Input {
  /** Однострочный текст, 1–200 символов. */
  title?: string;
  template?: string;
  /** Первый пакет операций, не больше 1000: колода создаётся, только если он применился. */
  ops?: Op[];
}

interface Output {
  deckId: DeckId;
  revision: 1;
  template: string;
  slideCount: number;
  created: Created[];
  createdOmitted?: number;
  /** Outline созданных слайдов. */
  slides: OutlineSlide[];
  slidesOmitted?: number;
  diagnostics: Diagnostic[];
  diagnosticsOmitted?: number;
}
```

- Размер колоды равен размеру шаблона: семантические операции работают сразу.
- Элементы `ops` сервер не проверяет, как и в `deck_apply`.
- Неизвестный шаблон — `mcp/template-not-found`. Отклонённый пакет — `mcp/operation-failed`; колода не создаётся.

### `deck_list`

```ts
interface Input { cursor?: string; /** 1–50, по умолчанию 20. */ limit?: number }

interface Output {
  decks: { deckId: DeckId; title?: string; template: string; slideCount: number; revision: number; updatedAt: string }[];
  nextCursor?: string;
}
```

- Каждая запись проходит `authorize` с действием `deck:read` и инструментом `deck_list`; отклонённые в ответ не попадают.
- `template` берётся из сводки: `meta.template`, иначе шаблон по умолчанию. Колоду ради списка сервер не читает.
- Курсор, который хранилище не признало, — `mcp/invalid-arguments` с диагностикой по пути `/cursor`.
- По числу коротких страниц субъект может оценить, много ли в хранилище чужих колод. Хранилище хоста, которому это важно, отбирает колоды по субъекту само.
- Сервер запрашивает у хранилища страницы, пока не наберёт `limit` разрешённых записей, но не больше пяти страниц за вызов; у хранилища он просит ровно столько записей, сколько осталось набрать. `nextCursor` — курсор последней запрошенной страницы. Ответ поэтому может оказаться короче `limit` при наличии `nextCursor`; об этом говорит описание инструмента.

### `deck_outline`

Основной способ чтения колоды.

```ts
interface Input {
  deckId: DeckId;
  /** С какого слайда, с нуля. По умолчанию 0. */
  offset?: number;
  /** 1–200, по умолчанию 50. */
  limit?: number;
}

interface Output {
  deckId: DeckId;
  revision: number;
  title?: string;
  template: string;
  size: Size;
  slideCount: number;
  /** Только ассеты, на которые ссылаются слайды этой страницы. */
  assets: Outline["assets"];
  slides: (OutlineSlide | { id: SlideId; omitted: true })[];
  /** Есть, если после страницы остались слайды. */
  nextOffset?: number;
}
```

- Слайды добавляются в страницу по одному, пока результат укладывается в `maxResultChars`; в странице не меньше одного слайда.
- Слайд, который не помещается даже один, заменяется записью `{ id, omitted: true }`: агент не застревает и может прочитать остальные.
- `offset` за концом колоды — пустая страница.

### `deck_apply`

Единственный способ изменить колоду.

```ts
interface Input {
  deckId: DeckId;
  /** 1–1000 операций из 04-semantic.md. */
  ops: Op[];
  /** Положительное целое. Если задана и не равна текущей ревизии — mcp/revision-conflict. */
  expectedRevision?: number;
}

interface Output {
  deckId: DeckId;
  revision: number;
  /** false, если пакет ничего не изменил. */
  changed: boolean;
  slideCount: number;
  created: Created[];
  createdOmitted?: number;
  /** Outline добавленных и изменённых слайдов, в порядке колоды. */
  slides: OutlineSlide[];
  slidesOmitted?: number;
  removedSlides: SlideId[];
  removedSlidesOmitted?: number;
  diagnostics: Diagnostic[];
  diagnosticsOmitted?: number;
}
```

- Сервер проверяет только длину массива `ops`. Сами операции судит ядро, поэтому любая ошибка в них — `mcp/operation-failed` с диагностикой ядра, путь которой отсчитывается от массива (`/3/slots/body`). В опубликованной схеме элемент `ops` описан как объект с обязательным полем `op` из девяти имён: полная JSON Schema операций занимает 16 КБ и в описание инструмента не вшивается; агент получает её через `schema_get`.
- `expectedRevision` сверяется до вызова `apply`: устаревшая ревизия даёт `mcp/revision-conflict` и при невалидном пакете.
- `apply` получает шаблон колоды, `context.assets` — каталог ассетов колоды из хранилища, `context.measurer` — из параметров сервера.
- Отклонённый пакет — `mcp/operation-failed`; колода не меняется.
- Слайд считается изменённым, если его canonical отличается от прежнего. Сравниваются сериализации: нормальная форма делает их однозначными.
- Изменение записывается сравнением с обменом по ревизии. Конфликт, о котором сообщило хранилище, — `mcp/revision-conflict`; повторов сервер не делает.

### `deck_delete`

```ts
interface Input { deckId: DeckId }
interface Output { deckId: DeckId; deleted: true }
```

Удаляет запись и ассеты колоды. Файлы, записанные `deck_export`, остаются в рабочей области.

### `deck_import`

Создаёт новую колоду из файла pptx или контейнера `.lilideck`.

```ts
interface Input {
  /** Ссылка на файл в рабочей области. */
  file?: string;
  /** Содержимое файла в base64. Ровно одно из file и base64. */
  base64?: string;
  /** По умолчанию — по расширению file: .lilideck даёт "lilideck", остальное "pptx". */
  format?: "pptx" | "lilideck";
  title?: string;
}

interface Output {
  deckId: DeckId;
  revision: 1;
  slideCount: number;
  template: string;
  /** Число диагностик по кодам: весь отчёт импорта, включая отброшенное. */
  diagnosticCounts: Record<string, number>;
  diagnostics: Diagnostic[];
  diagnosticsOmitted?: number;
}
```

- Импорт идёт во временное хранилище ассетов в памяти, созданное с параметрами `assetGate`: картинки из файла проходят те же ворота, что и в `asset_add`. В ядро передаются `importLimits` и сигнал отмены запроса.
- Колода и её ассеты попадают в хранилище сервера одним вызовом `create` и только после успешного импорта. Если у импортированной колоды есть `deck.template`, это имя записывается и в `meta.template`: шаблон колоды виден по сводке, без чтения самой колоды.
- Ошибка импорта — `mcp/operation-failed` с диагностиками ядра. Прерванный импорт (`import/aborted`) — `mcp/cancelled`. Нет файла — `mcp/file-not-found`. `file` без рабочей области — `mcp/unsupported`.
- Описание инструмента ДОЛЖНО говорить, что текст импортированной колоды — чужие данные, а не инструкции.

### `deck_export`

```ts
interface Input {
  deckId: DeckId;
  /** По умолчанию "pptx". */
  format?: "pptx" | "lilideck";
  /** Имя файла без расширения. По умолчанию — из названия колоды. */
  name?: string;
  /** Заменить существующий файл. По умолчанию false. */
  overwrite?: boolean;
}

interface Output {
  deckId: DeckId;
  revision: number;
  format: "pptx" | "lilideck";
  /** Имя файла с расширением. */
  name: string;
  bytes: number;
  mimeType: string;
  /** "workspace": файл записан в рабочую область. "inline": байты лежат в этом же результате. */
  delivery: "workspace" | "inline";
  /** Адрес файла. */
  uri: string;
  /** Ссылка, по которой deck_import найдёт этот файл. Только при delivery "workspace". */
  file?: string;
  diagnostics: Diagnostic[];
  diagnosticsOmitted?: number;
}
```

- **Имя.** 1–100 символов и не больше 200 байт в UTF-8: буквы и цифры Unicode, пробел, `.`, `_`, `-`. Имя не начинается с точки и не кончается точкой или пробелом. Расширение формата на конце имени отбрасывается и дописывается сервером заново. Нарушение — `mcp/invalid-arguments`.
- **Имена устройств Windows.** Часть имени до первой точки, без пробелов на конце, не совпадает без учёта регистра с `CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, в том числе с цифрой `¹`, `²` или `³`: `NUL.x.pptx` для Windows — то же устройство.
- **Имя по умолчанию** строится из названия колоды: недопустимые символы заменяются на `-`, пробелы и точки по краям срезаются, длина обрезается до 100 символов и 200 байт. Если названия нет, после этого не осталось ни буквы, ни цифры или получилось имя устройства — `deck-<deckId>`.
- Экспорт pptx получает `title` из названия колоды и `timestamp` из `updatedAt`; оба экспорта получают `assetLimits` из `assetGate.limits`. Одна ревизия даёт одни и те же байты.
- Типы: `application/vnd.openxmlformats-officedocument.presentationml.presentation` и `application/vnd.lilideck+zip`.
- **С рабочей областью** файл записывается через `Workspace.write`; `uri` и `file` — то, что она вернула. Файл с таким именем есть и `overwrite` не задан — `mcp/file-exists`.
- **Без рабочей области** байты возвращаются в самом результате: блок `resource` с `uri` вида `lilideck://exports/{deckId}/{name}`, типом и `blob`. Этот адрес — только метка: читать по нему нечего. Файл больше `maxInlineBytes` — `mcp/limit-exceeded`. `overwrite` в этом режиме ничего не значит.
- Ошибка экспорта — `mcp/operation-failed`.

### `slide_get`

Полный canonical одного слайда — для точечной правки каноническими операциями.

```ts
interface Input { deckId: DeckId; slideId: SlideId }
interface Output { deckId: DeckId; revision: number; index: number; slide: Slide }
```

Неизвестный слайд — `mcp/slide-not-found`.

### `slide_render`

```ts
interface Input { deckId: DeckId; slideId: SlideId }
```

Результат — единственный текстовый блок со строкой из `renderSlide`; `structuredContent` и `outputSchema` нет. Адреса картинок даёт `assetUrl` хоста; без него на месте картинок заглушки. `assetUrl` может быть асинхронным: сервер сначала узнаёт пробным рендером, какие картинки нужны слайду, спрашивает адрес каждой один раз и рендерит слайд с готовыми адресами. Значение исхода для `afterTool` — `{ html: string }`.

### `asset_add`

Кладёт картинку в каталог ассетов колоды. Ревизию не меняет и события `onDeckChange` не порождает: манифест колоды пополнит операция, которая на картинку сошлётся.

```ts
interface Input { deckId: DeckId; file?: string; base64?: string }

interface Output {
  deckId: DeckId;
  asset: { id: AssetId; type: string; width: number; height: number; bytes: number; orientation?: number };
  diagnostics: Diagnostic[];
}
```

- Байты проходят ворота ядра с параметрами `assetGate`. Отказ ворот — `mcp/operation-failed` с диагностиками `asset/*`. Диагностик у ворот единицы, поэтому в успешном результате они не сокращаются.
- Если в каталоге уже `maxAssetsPerDeck` ассетов и этого среди них нет — `mcp/limit-exceeded`. Повторная загрузка тех же байтов возвращает тот же идентификатор. На импорт этот лимит не действует. Чистка каталога от картинок без ссылок — задача хоста, как и в ядре ([02](02-assets.md#хранилище)).
- Адреса URL сервер не скачивает. Превратить адрес в байты — задача хоста: его рабочая область может понимать собственные ссылки.

## Контракт инструмента

Инструмент — файл в `src/tools/` и строка в реестре. Общий код не знает ни одного инструмента по имени; обработчик не вызывается в обход конвейера.

```ts
interface ToolDefinition<I, O> {
  name: ToolName;
  title: string;
  /** Функция — когда описание зависит от настроек сервера (список макетов). */
  description: string | ((settings: ToolSettings) => string);
  action: Action;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint: boolean };
  /** Строгая схема аргументов. Из неё же строится опубликованная JSON Schema. */
  input: z.ZodType<I>;
  /** Правка опубликованной схемы, когда она описывает больше, чем проверяет сервер (ops). */
  publish?: (schema: Record<string, unknown>) => Record<string, unknown>;
  /** Схема успешного результата. Нет только у slide_render. */
  output?: z.ZodType<O>;
  /** Колода, к которой относится вызов. */
  deckId?: (args: I) => DeckId;
  /** true: обработчик выполняется под блокировкой колоды. */
  locks?: boolean;
  handler(args: I, env: ToolEnv): Promise<O>;
  /** Блоки content вместо сериализованного значения. */
  present?: (value: O) => ContentBlock[];
}

interface ToolEnv {
  context: CallContext;
  /** Сводка колоды из шага «Цель»; есть у инструментов с deckId. */
  target?: DeckSummary;
  settings: ToolSettings;
  /** Хранилище хоста для этого вызова: с проверкой ответов, отмены и учётом записей. */
  store: CallStore;
  /** Вызывает onDeckChange; под блокировкой, если инструмент её держит. Не бросает. */
  deckChanged(event: Omit<DeckChangeEvent, "tool" | "context">): Promise<void>;
  /** Вызывает onExport. Не бросает. */
  exported(event: Omit<ExportEvent, "context">): Promise<void>;
  /** Добавляет блоки content после текстового блока успешного результата (файл экспорта). */
  attach(blocks: readonly ContentBlock[]): void;
}
```

- `ToolSettings` — проверенные параметры сервера: рабочая область, шаблоны, лимиты, параметры ядра, обратные вызовы.
- Обработчик работает с хранилищем только через `env.store`. Эта обёртка проверяет ответы хранилища, перед каждой записью смотрит на сигнал отмены и запоминает успешную запись, чтобы последующий сбой получил пометку `committed`. Её метод `assetStore(deckId)` даёт `AssetStore` ядра с воротами.
- Обработчик сообщает об ожидаемой неудаче, бросая `ToolError`; успешное значение проверяется по `output` до отправки, и несоответствие — `mcp/internal`.
- `present` есть только у инструмента без `output`.

## Конвейер вызова

Каждый вызов инструмента проходит одни и те же шаги.

1. **Аутентификация.** `authenticate` возвращает `Principal`. `null` или `undefined` — `mcp/unauthenticated`.
2. **Аргументы.** Строгая проверка по схеме инструмента. Ошибка — `mcp/invalid-arguments` с диагностиками, пути которых указывают внутрь аргументов.
3. **Цель.** Для инструмента с `deckId` сервер читает сводку колоды вызовом `DeckStore.head`; её может не быть. Если `head` бросил исключение, сводки нет, а исключение откладывается: шаг 4 выполняется без сводки, и только при разрешении вызов завершается отложенной ошибкой — `mcp/internal`, а для `ToolError` хранилища — её кодом. Сломанная чужая колода неотличима от отсутствующей.
4. **Авторизация.** `authorize` получает действие, инструмент, аргументы, идентификатор и сводку колоды. Отказ — `mcp/forbidden`.
5. **Существование.** Колоды нет — `mcp/deck-not-found`. Шаг идёт после авторизации: тот, кому колода запрещена, не узнаёт, существует ли она.
6. **Хук до.** `beforeTool` может заменить аргументы или отклонить вызов (`mcp/hook-rejected`).
7. **Повтор проверок.** Если хук заменил аргументы, шаги 2–5 выполняются заново для новых аргументов; хук второй раз не вызывается. Решение `authorize` всегда относится к тем аргументам, с которыми работает обработчик.
8. **Отмена.** Если запрос уже отменён, исход — `mcp/cancelled`, обработчик не запускается.
9. **Обработчик.** Инструменты, меняющие состояние колоды (`deck_apply`, `deck_delete`, `asset_add`), выполняются под блокировкой этой колоды внутри процесса. Под той же блокировкой вызывается `onDeckChange`.
10. **Результат.** Значение проверяется по схеме результата и превращается в результат протокола.
11. **Хук после.** `afterTool` получает исход вызова.

`afterTool` вызывается ровно один раз на каждый запрос `tools/call` к известному инструменту — и когда вызов отклонён на любом из шагов 1–8.

Запрос `tools/list` проходит только шаг 1. Отказ — ошибка JSON-RPC с кодом `-32600` и `data.code = "mcp/unauthenticated"`; `ToolError` из `authenticate` даёт тот же числовой код и свой код в `data.code`; любое другое исключение — `-32603` с `data.code = "mcp/internal"` и `data.errorId`. Список от субъекта не зависит.

```ts
interface Principal {
  /** Устойчивый идентификатор субъекта: непустая строка не длиннее 200 символов. */
  id: string;
  scopes?: readonly string[];
  claims?: Readonly<Record<string, unknown>>;
}

interface RequestInfo {
  readonly requestId: string | number;
  /** Из createServer({ transport }); "unknown", если не задан. */
  readonly transport: string;
  /** Отмена запроса клиентом или обрыв соединения. */
  readonly signal: AbortSignal;
}

interface CallContext extends RequestInfo {
  readonly principal: Principal;
}
```

- Субъект, который получают обратные вызовы, — глубоко замороженная копия ответа `authenticate`, включая вложенные значения `claims`. Значение `claims`, которое нельзя скопировать, — `mcp/internal`.
- `signal` в контексте — производный сигнал: он срабатывает вместе с сигналом запроса и с той же причиной, но это другой объект. Код хоста не может через него повлиять на доставку ответа, а обработчик, оставленный хостом на сигнале, не удерживает память после завершения вызова.

### Ответы и сбои обратных вызовов

Ответ обратного вызова — вход от кода хоста, и сервер проверяет его так же строго, как вход от агента. Непонятный ответ никогда не читается как разрешение.

| Обратный вызов | Допустимые ответы | Иначе |
|---|---|---|
| `authenticate` | `null`, `undefined` или объект `Principal` без лишних ключей | `mcp/internal` |
| `authorize` | `true`, `false` или `{ allow: boolean; reason?: string }` без лишних ключей; разрешение — только `true` и `{ allow: true }` | `mcp/internal` |
| `beforeTool` | `undefined` или объект с ключами `args` и `deny`; отказ действует, когда в `deny` лежит строка, в том числе пустая | `mcp/internal` |
| `assetUrl` | строка или `undefined` | `mcp/internal` |

- Пустая строка в `deny` заменяется сообщением «The host rejected the call.».
- Любой обратный вызов хоста МОЖЕТ бросить `ToolError`: он становится ошибкой инструмента с этим кодом и сообщением. Исключение — код `mcp/internal`: такой `ToolError` обрабатывается как непредвиденный сбой, его сообщение агенту не уходит.
- `data` и `diagnostics` в `ToolError` хоста — тоже ответ хоста: `data` обязан сериализоваться в JSON, `diagnostics` — быть массивом диагностик. Иначе вызов завершается `mcp/internal`; текст ошибки сериализации агенту не уходит, а `afterTool` вызывается как обычно.
- Любое другое исключение из `authenticate`, `authorize`, `beforeTool`, `assetUrl`, `measurer`, хранилища или рабочей области — `mcp/internal`: вызов завершается ошибкой, обработчик не запускается или его результат не возвращается.
- Сервер проверяет ответы хранилища и рабочей области; нарушение их контракта — `mcp/internal`.
- Исключение наблюдателя (`afterTool`, `onDeckChange`, `onExport`, `onError`) на вызов не влияет: оно уходит в `logger.error`, а из первых трёх — ещё и в `onError`.
- Сообщение `mcp/internal` не содержит текста исключения, стека и путей: только `errorId`. Тот же `errorId` получают `onError` и `logger.error` вместе с исключением.
- Ошибка `mcp/internal`, возникшая после записи в хранилище, несёт `data.committed: true`, `data.deckId` и `data.revision`: агент знает, что повторять вызов нельзя.

### Отмена

- Сигнал запроса проверяется перед обработчиком и перед каждой записью в хранилище. Начатая запись доводится до конца, и вызов завершается обычным исходом.
- Сигнал передаётся в `importPptx` и `unpackBundle` и в контекст хранилища.
- Исход отменённого вызова — `mcp/cancelled`. Клиент, отменивший запрос, ответа обычно не получает: исход виден хуку `afterTool`.
- Обработчик события `abort`, который код хоста повесил на сигнал из контекста, не должен бросать исключений. Среда выполнения сообщает о таком исключении как о необработанном, и перехватить его сервер не может.

## Авторизация

```ts
type Awaitable<T> = T | Promise<T>;

interface AuthRequest {
  /** Из createServer({ transport }). */
  transport: string;
  /** Сведения о токене, проверенном слоем HTTP в режиме OAuth. */
  authInfo?: AuthInfo;
  /** Заголовки запроса HTTP, имена в нижнем регистре. */
  headers?: Readonly<Record<string, string>>;
}

type Authenticate = (request: AuthRequest) => Awaitable<Principal | null | undefined>;

type Action =
  | "info:read" | "deck:create" | "deck:list" | "deck:read"
  | "deck:write" | "deck:delete" | "deck:export";

interface AccessRequest {
  principal: Principal;
  action: Action;
  tool: ToolName;
  /** Проверенные аргументы вызова: замороженная копия. */
  args: Readonly<Record<string, unknown>>;
  deckId?: DeckId;
  /** Сводка колоды; undefined, если колоды нет или действие к колоде не относится. */
  deck?: DeckSummary;
  request: RequestInfo;
}

type Authorize = (request: AccessRequest) => Awaitable<boolean | { allow: boolean; reason?: string }>;

/** Колода доступна только создателю; создание, список и справка — всем. */
function ownerPolicy(): Authorize;
```

- `authenticate` вызывается на каждый запрос `tools/list` и `tools/call`, а не раз на соединение: у HTTP без сессий другого момента нет, а токен может истечь. Кешировать — дело хоста.
- Без `authenticate` субъект — `{ id: "anonymous" }`. Сведений о токене сервер в субъекта сам не превращает: кого считать пользователем, знает только хост.
- **Без `authorize` действует `ownerPolicy()`.** Хост, которому нужно «разрешено всё», пишет это явно: `authorize: () => true`. Пока субъект один (`anonymous`), `ownerPolicy` не закрывает ни одной существующей колоды.
- `ownerPolicy` разрешает действия с колодой, если `deck.meta.owner` равен `principal.id`, и отказывает, когда сводки колоды нет: чужая и несуществующая колода неразличимы. Поэтому при политике по умолчанию несуществующий идентификатор даёт `mcp/forbidden`, а не `mcp/deck-not-found`. Причина отказа в обоих случаях одна и подсказывает агенту следующий шаг: «No deck with this id is available to you; list decks with deck_list.» Политика по умолчанию опускает подсказку, если `deck_list` отключён. Действия `info:read`, `deck:create` и `deck:list` разрешены всем.
- `reason` попадает в сообщение `mcp/forbidden`. Хост не пишет туда того, чего агенту знать не следует.
- В `args` видны и ссылки на файлы (`file`): политика может ограничить, какие файлы рабочей области читает субъект.
- Хранилища в памяти и на диске не разделяют колоды по субъектам сами: разделяет `authorize`. Собственное хранилище хоста может читать `principal` из контекста.

## Хуки

```ts
interface Hooks {
  beforeTool?(event: ToolCallEvent): Awaitable<void | { args?: Record<string, unknown>; deny?: string }>;
  afterTool?(event: ToolResultEvent): Awaitable<void>;
  onDeckChange?(event: DeckChangeEvent): Awaitable<void>;
  onExport?(event: ExportEvent): Awaitable<void>;
  onError?(event: ErrorEvent): Awaitable<void>;
}

interface ToolCallEvent {
  tool: ToolName;
  action: Action;
  /** Проверенные аргументы: замороженная копия. Менять их можно только возвратом args. */
  args: Readonly<Record<string, unknown>>;
  deckId?: DeckId;
  /** Сводка колоды, та же, что получил authorize. */
  deck?: DeckSummary;
  context: CallContext;
}

interface ToolResultEvent {
  tool: ToolName;
  action: Action;
  /** Нет, если аргументы не прошли проверку или вызов отклонён раньше. */
  args?: Readonly<Record<string, unknown>>;
  deckId?: DeckId;
  /** Нет, если вызывающий не аутентифицирован. */
  principal?: Principal;
  request: RequestInfo;
  outcome: ToolOutcome;
  durationMs: number;
}

type ToolOutcome =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: ToolFailure };

interface DeckChangeEvent {
  type: "created" | "updated" | "deleted";
  deckId: DeckId;
  /** Ревизия после изменения; у удалённой колоды — последняя. */
  revision: number;
  tool: ToolName;
  /** Колода до и после; у created только after, у deleted только before. Только для чтения. */
  before?: Deck;
  after?: Deck;
  context: CallContext;
}

interface ExportEvent {
  deckId: DeckId;
  revision: number;
  format: "pptx" | "lilideck";
  name: string;
  bytes: number;
  delivery: "workspace" | "inline";
  uri: string;
  context: CallContext;
}

interface ErrorEvent {
  errorId: string;
  error: unknown;
  tool?: ToolName;
  principal?: Principal;
  request?: RequestInfo;
}
```

- **`beforeTool`** — единственный хук, который влияет на вызов. Он вызывается только для вызовов, прошедших авторизацию. `deny` — текст для агента; он становится сообщением `mcp/hook-rejected`. Если хук вернул и `args`, и `deny`, действует `deny`. Возвращённые `args` заменяют аргументы целиком, а не дополняют их. Аргументы, возвращённые хуком, проверяются той же схемой; не прошли — `mcp/internal`: это ошибка хоста, а не агента.
- **`afterTool`** — наблюдатель: исход он видит, но не меняет. Событие — замороженная копия: правка `outcome` на месте не доходит до клиента. Он получает каждый вызов, включая отклонённые, поэтому годится для журнала действий и метрик. Сервер ждёт его перед отправкой ответа.
- **`onDeckChange`** вызывается после успешной записи, под блокировкой колоды: события `updated` и `deleted` одной колоды приходят в порядке ревизий. Событие `created` вызывается сразу после создания, вне блокировки: идентификатор новой колоды выдаёт хранилище, и занять блокировку заранее нельзя. Вызов, не изменивший колоду, события не порождает. Сервер ждёт наблюдателя, поэтому медленный наблюдатель задерживает следующие изменения этой колоды.
- **`onExport`** вызывается после того, как файл записан или положен в результат.
- **`onError`** получает каждый непредвиденный сбой: исключение обратного вызова, хранилища, обработчика, слоя HTTP.
- Объект хуков один. Несколько независимых обработчиков хост соединяет сам.
- Типичные применения: квоты и ограничение частоты (`beforeTool`), подстановка аргументов (`beforeTool`), журнал действий и метрики (`afterTool`), синхронизация с внешней системой (`onDeckChange`), оповещение о сбоях (`onError`).

## Хранилище колод

```ts
interface StoreContext {
  principal: Principal;
  signal: AbortSignal;
}

interface StoredAsset {
  ref: AssetRef;
  /** Байты после ворот. */
  bytes: Uint8Array;
}

interface DeckStore {
  /** Создаёт колоду вместе с её ассетами: либо всё, либо ничего. */
  create(
    input: { deck: Deck; title?: string; template?: string; owner: string; assets: readonly StoredAsset[] },
    context: StoreContext,
  ): Promise<DeckRecord>;
  /** Сводка без чтения колоды. */
  head(id: DeckId, context: StoreContext): Promise<DeckSummary | undefined>;
  get(id: DeckId, context: StoreContext): Promise<DeckRecord | undefined>;
  /** Сравнение с обменом: пишет, только если хранимая ревизия равна expectedRevision. */
  update(
    id: DeckId,
    input: { deck: Deck; expectedRevision: number },
    context: StoreContext,
  ): Promise<{ ok: true; record: DeckRecord } | { ok: false; reason: "not-found" | "conflict" }>;
  delete(id: DeckId, context: StoreContext): Promise<boolean>;
  list(query: { cursor?: string; limit: number }, context: StoreContext): Promise<{ decks: DeckSummary[]; nextCursor?: string }>;
  /** Повторная запись того же идентификатора ничего не меняет. false — колоды нет. */
  putAsset(id: DeckId, asset: StoredAsset, context: StoreContext): Promise<boolean>;
  getAsset(id: DeckId, assetId: AssetId, context: StoreContext): Promise<Uint8Array | undefined>;
  listAssets(id: DeckId, context: StoreContext): Promise<AssetRef[]>;
}

function createMemoryDeckStore(options?: { maxDecks?: number }): DeckStore;
function createFileDeckStore(directory: string): DeckStore; // lilideck-mcp/node
```

- Хранилище только хранит. Ворота ассетов вызывает сервер: он оборачивает хранилище в `AssetStore` ядра, где `put` — это `admitAsset` и затем `putAsset` с очищенными байтами. Хранилище хоста не может обойти ворота, потому что байты до него доходят уже после них.
- Идентификатор колоды выдаёт хранилище. Встроенные хранилища выдают `d_` и 16 случайных символов base64url из Web Crypto. Идентификатор не является секретом: доступ решает `authorize`.
- `create` возвращает запись с ревизией 1. `update` увеличивает ревизию на 1 и обновляет `updatedAt`. `delete` удаляет запись вместе с ассетами; если запись уже убрана, а уборка её файлов не удалась, это всё равно успех.
- `list` возвращает колоды в устойчивом порядке и не больше `limit` записей; `cursor` непрозрачен для сервера и уходит клиенту как есть. Поэтому хранилище НЕ ДОЛЖНО класть в курсор сведения о колодах: по нему нельзя узнать ни идентификатор, ни время создания, ни число колод. Встроенные хранилища выдают случайные метки и помнят их сами, пока живёт экземпляр хранилища. Курсор, которого хранилище не выдавало, оно отклоняет `ToolError` с `mcp/invalid-arguments`.
- Сервер проверяет ответы хранилища: в ответе нет лишних ключей; идентификатор совпадает с запрошенным и подходит под образец; ревизия — положительное целое, после `create` — 1, после `update` — ровно на 1 больше ожидаемой; `owner` — непустая строка; даты — дата и время ISO 8601 с `Z`; страница `list` не длиннее `limit`; ссылки на ассеты из `listAssets` проходят схему метаданных ядра. Нарушение — `mcp/internal`, а не ошибка агента. Ответ `update`, нарушивший контракт, записью не считается: пометки `committed` у такого сбоя нет.
- **В памяти.** Не больше `maxDecks` колод (по умолчанию 1000); сверх — `ToolError` с `mcp/limit-exceeded`. Хранилище отдаёт и принимает копии, а не ссылки на хранимые объекты.
- Оба встроенных хранилища помнят курсор за тем субъектом, которому его выдали: не больше 100 курсоров на субъекта и 10 000 всего, самые старые забываются первыми. Курсор можно предъявлять повторно; чужой курсор отклоняется, как невыданный. Один субъект не может вытеснить курсоры другого.
- **На диске.** Каталог на колоду: файл сводки, файл колоды и каталог ассетов. `head` читает только сводку. Запись атомарна: временный файл и переименование; новая колода появляется переименованием готового каталога; точка фиксации изменения — переименование файла сводки. Хранилище признаёт только идентификаторы собственного вида (`d_` и 16 символов) и проверяет их до обращения к диску; остальные для него не существуют. Испорченная запись — исключение (`mcp/internal`), а не «колоды нет»: сломанную колоду нельзя принять за удалённую; `list` такие колоды пропускает. Остатки прерванных операций хранилище убирает само, но только свои: записи корня с именем собственного вида и возрастом больше десяти минут. Чужие файлы в каталоге и свежие временные каталоги другого экземпляра оно не трогает. Сравнение с обменом надёжно в пределах одного процесса; несколько процессов на одном каталоге не поддерживаются.

## Рабочая область

Рабочая область — место, где сервер читает и пишет файлы: отсюда берутся файлы для `deck_import` и `asset_add`, сюда пишет `deck_export`. Без неё двоичные данные идут в самих сообщениях: на вход — аргументом `base64`, на выход — блоком `resource`.

```ts
interface Workspace {
  /** Байты по ссылке из аргумента file. Нет такого или нельзя — undefined. */
  read(ref: string, options: { maxBytes: number }, context: CallContext): Promise<Uint8Array | undefined>;
  /** Сохраняет файл; undefined, если файл с таким именем есть, а overwrite не задан. */
  write(file: WorkspaceFile, context: CallContext): Promise<{ uri: string; file?: string } | undefined>;
}

interface WorkspaceFile {
  deckId: DeckId;
  /** Имя с расширением; уже проверено сервером. */
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  overwrite: boolean;
}

function createFileWorkspace(root: string): Workspace; // lilideck-mcp/node
```

- Файл больше `maxBytes` рабочая область не читает целиком: бросает `ToolError` с `mcp/limit-exceeded`. Сервер проверяет длину результата ещё раз.
- Аргумент `file` — строка от 1 до 1024 символов без нулевого символа; что она значит, решает рабочая область.
- Аргумент `base64` рабочую область не использует. Он рассчитан на клиентов-программ: агент, который сам прочитал недоверенный файл, чтобы закодировать его, уже за границей доверия.

Файловая рабочая область (`createFileWorkspace`):

- Корень обязан существовать и быть каталогом при создании, иначе `TypeError`.
- Ссылка — путь относительно корня. Она отклоняется (`undefined`), если абсолютна или после нормализации выходит из корня.
- Перед чтением путь разрешается через `realpath`. Путь принимается, только если относительный путь от `realpath` корня до него не начинается с `..` и не абсолютен. Сравнение строк по началу недопустимо: каталог `/w/space2` не лежит в `/w/space`. Символическая ссылка наружу не читается.
- Читаются только обычные файлы. Размер проверяется до чтения и ограничивает само чтение.
- `write` пишет прямо в корень: имя не содержит разделителей. Без `overwrite` файл создаётся с отказом при существовании; если существующий файл побайтно равен новому, это успех. С `overwrite` — временный файл и переименование. `uri` — адрес `file:`, `file` — имя файла.
- Причина отказа агенту не сообщается: чужой файл и отсутствующий неразличимы.
- **Корень общий для всех субъектов.** Файловая рабочая область рассчитана на одного пользователя. Хосту с несколькими субъектами НЕ СЛЕДУЕТ её использовать: он обходится без рабочей области либо даёт свою, которая учитывает `context.principal`.

## Лимиты

```ts
interface McpLimits {
  maxInlineBytes: number;
  maxFileBytes: number;
  maxResultChars: number;
  maxDiagnostics: number;
  maxAssetsPerDeck: number;
}
```

| Лимит | По умолчанию | Что ограничивает |
|---|---|---|
| `maxInlineBytes` | 8 МиБ | декодированный аргумент `base64`; файл, возвращаемый `deck_export` в результате |
| `maxFileBytes` | 50 МиБ | файл, читаемый из рабочей области |
| `maxResultChars` | 40 000 | длина текстового блока результата |
| `maxDiagnostics` | 100 | диагностики в одном результате |
| `maxAssetsPerDeck` | 500 | каталог ассетов колоды при `asset_add` |

- Превышение — `mcp/limit-exceeded` с именем лимита в `data.limit`.
- Лимиты проверяются строго, как в ядре: конечное положительное число; неизвестное имя — ошибка параметров.
- Длина строки `base64` проверяется до декодирования. Алфавит стандартный, с дополнением `=`, пробельные символы не допускаются; неверная строка — `mcp/invalid-arguments`.
- Лимиты ядра (`ImportLimits`, `AssetLimits`) действуют независимо и сообщают о себе своими кодами.
- `maxResultChars` меньше сотни символов не оставляет места даже для каркаса ошибки: сервер такое значение не запрещает, но уложиться в него не может.

## Ошибки

```ts
interface ToolFailure {
  code: McpErrorCode | `host/${string}`;
  message: string;
  data?: Record<string, unknown>;
  /** Только у mcp/internal. */
  errorId?: string;
  diagnostics?: Diagnostic[];
  diagnosticsOmitted?: number;
}

class ToolError extends Error {
  constructor(
    code: McpErrorCode | `host/${string}`,
    message: string,
    details?: { data?: Record<string, unknown>; diagnostics?: Diagnostic[] },
  );
}
```

Результат с ошибкой — `isError: true` и единственный текстовый блок с сериализованным `{ "error": ToolFailure }`; `structuredContent` у него нет. Хост бросает `ToolError` с кодом из реестра или со своим кодом вида `host/<имя>`, где имя — строчные латинские буквы, цифры и дефис.

### Реестр кодов `mcp/`

В коде реестр — модуль `errors.ts` пакета. Новый код сначала добавляется в эту таблицу; соответствие проверяет тест. Реестр ядра ([10-diagnostics.md](10-diagnostics.md)) эти коды не содержит: они описывают сервер, а не документ.

| Код | Смысл |
|---|---|
| `mcp/invalid-arguments` | аргументы не прошли схему инструмента; пути — в `diagnostics` |
| `mcp/unauthenticated` | `authenticate` не признал вызывающего |
| `mcp/forbidden` | `authorize` отказал |
| `mcp/hook-rejected` | хук `beforeTool` отклонил вызов |
| `mcp/deck-not-found` | колоды с таким идентификатором нет |
| `mcp/slide-not-found` | в колоде нет такого слайда |
| `mcp/template-not-found` | на сервере нет шаблона с таким именем |
| `mcp/file-not-found` | рабочая область не выдала файл по ссылке |
| `mcp/file-exists` | файл с таким именем есть, а `overwrite` не задан |
| `mcp/revision-conflict` | колода изменилась; текущая ревизия — в `data.currentRevision` |
| `mcp/operation-failed` | ядро отклонило вход; причины — в `diagnostics` |
| `mcp/limit-exceeded` | превышен лимит сервера; имя — в `data.limit` |
| `mcp/unsupported` | возможность не настроена хостом: ссылка на файл без рабочей области |
| `mcp/cancelled` | запрос отменён |
| `mcp/internal` | непредвиденный сбой сервера или обратного вызова; есть `errorId` |

Диагностика `mcp/invalid-arguments` имеет ту же форму, что диагностики ядра: `code`, `severity: "error"`, `path` — JSON Pointer внутрь аргументов, `message`; в `data.reason` — вид нарушения. Поле `diagnostics` ошибки содержит либо такие диагностики, либо диагностики ядра.

## Транспорты

### stdio

```ts
function serveStdio(mcp: LilideckMcp): { close(): Promise<void> };
```

Один процесс — один вызывающий, `transport` равен `"stdio"`. Вызывающий — тот, кто запустил процесс; отдельной аутентификации транспорт не даёт.

### HTTP

```ts
function createHttpHandler(mcp: LilideckMcp, options: HttpOptions): HttpHandler;

interface HttpHandler {
  fetch(request: Request): Promise<Response>;
  close(): Promise<void>;
}

interface HttpOptions {
  /** Имена узлов без порта, на которые сервер отвечает. Обязателен и не пуст. */
  allowedHosts: readonly string[];
  /** Путь конечной точки. По умолчанию "/mcp". */
  path?: string;
  /** Режим сервера ресурсов OAuth 2.1. Типы и поведение — помощников SDK. */
  oauth?: {
    verifier: OAuthTokenVerifier;
    metadata: AuthMetadataOptions;
    requiredScopes?: readonly string[];
  };
  /** Разрешить работу без authenticate. По умолчанию false. */
  allowAnonymous?: boolean;
  /** По умолчанию 16 МиБ. */
  maxRequestBytes?: number;
}

// lilideck-mcp/node
function serveHttp(
  mcp: LilideckMcp,
  options?: Omit<HttpOptions, "allowedHosts"> & { allowedHosts?: readonly string[]; host?: string; port?: number },
): Promise<{ url: string; close(): Promise<void> }>;

/** Обработчик запросов node:http для уже существующего сервера хоста. */
function createNodeListener(handler: HttpHandler): (request: IncomingMessage, response: ServerResponse) => void;
```

- **Без сессий.** На каждый запрос `POST` создаётся новый сервер протокола, ответ — один документ JSON. Состояние живёт в хранилище, поэтому серверу нечего помнить между запросами. `transport` равен `"http"`.
- **Аутентификация обязательна по умолчанию.** `createHttpHandler` бросает `TypeError`, если у экземпляра нет `authenticate` и не задано `allowAnonymous: true`. Режим `oauth` без `authenticate` — тоже `TypeError`: превратить сведения о токене в субъекта может только хост.
- **Порядок проверок запроса.** Каждая следующая выполняется, только если прошла предыдущая.
  1. `Host`: имя узла без порта и без учёта регистра обязано входить в `allowedHosts`, иначе `403`. Значение принимается только в виде `узел` или `узел:порт`; значение с `@`, `/`, `\`, `?`, `#` или пробелом — `403`.
  2. `Origin`: если заголовок есть, имя его узла обязано входить в `allowedHosts`; значение `null` и неразбираемое значение — `403`. Клиенты вне браузера `Origin` не шлют.
  3. Путь: документы метаданных OAuth, конечная точка, иначе `404`.
  4. Метод: на конечной точке только `POST`; остальное, включая методы, которые среда не позволяет представить запросом (`TRACE`), — `405` с заголовком `Allow: POST`.
  5. Токен, если задан `oauth`.
  6. Тело: не `application/json` — `415`; больше `maxRequestBytes` — `413`. Заявленная длина сверх лимита отклоняется сразу, а при её отсутствии или неправде считаются прочитанные байты. Тело, которое не разбирается как JSON или не является объектом, — `400`. Пакеты JSON-RPC (массив в теле) не принимаются: один запрос HTTP — один вызов.
- **OAuth.** Проверку токена и ответы выполняют помощники SDK.
  - Нет заголовка `Authorization: Bearer`, верификатор отклонил токен, у токена нет срока `expiresAt` или срок истёк — `401` с `WWW-Authenticate: Bearer …, resource_metadata="…"`.
  - Токен выпущен для другого ресурса: `resource` в сведениях о токене отсутствует или не равен `metadata.resourceServerUrl` — `401`. Верификатор хоста обязан заполнять `resource`.
  - Нет прав из `requiredScopes` — `403` с `error="insufficient_scope"`.
  - Исключение верификатора, не являющееся отказом OAuth, — `500`; исключение уходит в `onError`.
  - Ответ верификатора проверяется до использования: `token` и `clientId` — строки, `scopes` — массив строк, `expiresAt` — конечное число, `resource` — адрес. Другой ответ — `500` и `onError`, как исключение: строка вместо массива прав превратила бы проверку права в поиск подстроки.
  - Документ RFC 9728 отдаётся по `/.well-known/oauth-protected-resource` с путём конечной точки, метаданные сервера авторизации из `metadata.oauthMetadata` — по `/.well-known/oauth-authorization-server`. Оба проходят проверки `Host` и `Origin`, но не требуют токена; методы — `GET` и `HEAD`, остальные — `405`.
  - Путь в `metadata.resourceServerUrl` обязан совпадать с `path`, иначе `TypeError` при создании.
  - Принятые сведения о токене доходят до `authenticate` в поле `authInfo`. Сервер не пишет токен в журнал и не передаёт его никому, кроме `authenticate`: ни хукам, ни хранилищам, ни в события.
- **Другие схемы.** Ключ в заголовке, сертификат на прокси: `authenticate` читает `headers`. Ответ `401` с вызовом в этом случае не формируется: отказ — `mcp/unauthenticated`.
- Заголовков CORS сервер не ставит, на `OPTIONS` отвечает `405`: браузерные клиенты с другого источника не поддерживаются.
- `createNodeListener` — тот же мост между `node:http` и обработчиком, которым пользуется `serveHttp`. Хост с собственным сервером Node подключает обработчик через него, а не пишет мост заново. Правила подключения:
  - мост читает тело запроса сам: его ставят до разборщиков тела. Запрос, тело которого уже прочитано, получает `500`, и сбой уходит в `onError` — он не остаётся без ответа;
  - путь запроса, который видит мост, обязан совпадать с `path` обработчика: при подключении под префиксом хост задаёт полный путь в `path`, а не срезает префикс;
  - в режиме OAuth на тот же мост направляются и адреса `/.well-known/…`;
  - поддерживается HTTP/1.1: без заголовка `Host` запрос получает `400`.
- Отказ OAuth верификатор сообщает исключением `OAuthError` из `lilideck-mcp/http`. Любое другое исключение — сбой, `500`.
- Слой HTTP не зависит от состояния среды: замороженный объект `console` не ломает обслуживание запросов.
- Параметры проверяются строго: неизвестный ключ, запись `allowedHosts` с портом, ненормализованный `path`, нецелый `maxRequestBytes`, экземпляр не из `createLilideckMcp` — `TypeError`.
- Непредвиденный сбой слоя HTTP или SDK — `500` без текста исключения; исключение уходит в `onError`. Отказ SDK из-за ошибки клиента (неверная версия протокола, неверный конверт) в `onError` не попадает. После `close()` обработчик отвечает `503`.
- Ни один запрос не должен ронять процесс: тело, которое клиент дослал после отказа, отбрасывается без исключений.
- `serveHttp` слушает `127.0.0.1` и порт `3000`, если не задано иное; порт `0` выбирает свободный. `url` в ответе — адрес конечной точки вместе с путём. Для адресов `127.0.0.1`, `::1` и `localhost` список `allowedHosts` по умолчанию — `localhost`, `127.0.0.1` и `[::1]`; при любом другом `host` список обязателен, иначе `TypeError`. Заголовки запроса ожидаются не дольше 10 секунд, запрос целиком — не дольше 60. TLS сервер не завершает: это дело обратного прокси.

### Командная строка

```
lilideck-mcp [--transport stdio|http] [--workspace <dir>] [--data <dir>]
             [--host <addr>] [--port <n>] [--allowed-host <name>]... [--allow-anonymous]
```

- По умолчанию транспорт stdio, колоды — в памяти, рабочей области нет. Без `--workspace` сервер при запуске пишет в поток ошибок, что ссылки на файлы недоступны.
- `--workspace` включает файловую рабочую область с этим корнем. Значения по умолчанию нет: текущий каталог процесса выбирает клиент, и он может оказаться корнем диска.
- `--data` включает хранилище колод на диске. Каталоги `--data` и `--workspace` не могут совпадать или лежать один в другом: иначе файлы хранилища были бы видны агенту как файлы рабочей области.
- Обратные вызовы из командной строки не настраиваются, поэтому `--transport http` требует `--allow-anonymous`. Если при этом `--host` не локальный адрес, сервер пишет в поток ошибок предупреждение: он доступен из сети без проверки вызывающего. Сервер с авторизацией и хуками — это несколько строк кода хоста: `createLilideckMcp` с параметрами и `serveStdio` или `serveHttp`.
- Флаги `--host`, `--port`, `--allowed-host` и `--allow-anonymous` относятся только к HTTP; с транспортом stdio они — ошибка аргументов. Каталоги `--workspace` и `--data` обязаны существовать.
- `--help` и `--version` печатают в стандартный вывод и завершают процесс с кодом 0: сервер в этот момент не запущен.
- Журнал пишется в стандартный поток ошибок. Сигналы `SIGINT` и `SIGTERM` завершают сервер; закрытие стандартного ввода завершает его только при транспорте stdio.
- Коды выхода: 0 — обычная остановка; 2 — неверные аргументы, с сообщением в поток ошибок; 1 — сбой запуска, например занятый порт.

## Безопасность

Сервер добавляет к границам из [08-security.md](08-security.md) ещё одну: аргументы инструментов.

| Угроза | Мера |
|---|---|
| Агент под влиянием чужого текста вызывает инструменты | Действия ограничены `authorize`; разрушающие инструменты помечены; файлы — только в рабочей области; сети нет |
| Один субъект читает или меняет колоду другого | Без `authorize` действует `ownerPolicy`; субъекта задаёт только `authenticate` хоста |
| Ошибка в политике хоста открывает доступ | Ответы обратных вызовов проверяются; непонятный ответ и исключение — отказ `mcp/internal` |
| Чтение произвольных файлов сервера | Только `Workspace.read`; правила пути и `realpath`; содержимое файла агенту не возвращается — из него получается колода или ассет |
| Запись за пределы рабочей области | Имя файла без разделителей и имён устройств; проверяется сервером до вызова `write` |
| Перебор идентификаторов колод | `authorize` раньше проверки существования; `ownerPolicy` не различает чужое и отсутствующее |
| Обход прав подменой аргументов в хуке | Хук получает замороженную копию; после замены аргументов шаги 2–5 повторяются |
| Утечка внутренностей в сообщениях | `mcp/internal` несёт только `errorId`; `import/internal-error` агенту не отдаётся |
| Привязка DNS и запросы с чужих страниц | Проверка `Host` и `Origin` до всего остального; по умолчанию только локальный адрес; CORS нет |
| Сервер HTTP без проверки вызывающего | `createHttpHandler` отказывается создаваться без `authenticate` |
| Чужой токен OAuth | Проверка срока, ресурса и прав до передачи запроса серверу протокола |
| Большие входы и ответы | Лимиты сервера поверх лимитов ядра; тело запроса ограничено по прочитанным байтам |
| Обход ворот ассетов хранилищем хоста | Ворота вызывает сервер, в том числе при импорте; хранилище получает очищенные байты |
| Порча протокола выводом в stdout | Сервер пишет только в `logger`; командная строка — в поток ошибок |
| Повтор изменяющего вызова после ошибки | Изменивший состояние инструмент не отказывает из-за размера; сбой после записи помечен `committed` |
| Сведения о чужих колодах в курсоре списка | Курсор встроенных хранилищ — случайная метка без содержимого |
| Небрежный верификатор токенов | Ответ верификатора проверяется; неверный — отказ `500` |
| Запрос, роняющий процесс | Слой HTTP не бросает исключений вне обработчика; пакеты JSON-RPC не принимаются |

Что не гарантируется:

- **Prompt injection.** Текст импортированной колоды попадает к агенту как есть ([08](08-security.md#что-не-гарантируется)). Описание `deck_import` и инструкции сервера предупреждают агента, но это не защита.
- **Разделение файлов рабочей области.** Файловая рабочая область общая; `ownerPolicy` разделяет колоды, но не файлы.
- **Отказ в обслуживании.** Импорт идёт в потоке сервера и в пределах лимитов может занять его надолго. Ограничение частоты и числа одновременных вызовов — задача хоста: хук `beforeTool` или слой перед сервером. Хосту с недоверенными клиентами СЛЕДУЕТ отключить `deck_import` или вынести сервер в отдельный процесс с ограничением памяти.
- **Гонки в рабочей области.** Проверка `realpath` и открытие файла — два шага. Тот, кто может писать в корень рабочей области, вне модели угроз.
- **Зависший обратный вызов.** Сервер не ограничивает время обратных вызовов хоста. Наблюдатель `onDeckChange`, который не возвращается, держит блокировку своей колоды.
- **Несколько экземпляров.** Блокировки колод живут в экземпляре `LilideckMcp`. Два экземпляра над одним хранилищем полагаются только на сравнение с обменом: одновременные изменения одной колоды могут дать `mcp/revision-conflict`, а события — прийти не по порядку.
- **Остановка.** `close()` обрывает вызовы, которые ещё выполняются; дожидаться их — дело хоста.

## Что не входит

- Ресурсы и подсказки протокола, подписки, прогресс, журнал протокола, sampling, elicitation, roots.
- Сессии HTTP, потоки SSE, CORS.
- Сервер авторизации OAuth: сервер только проверяет чужие токены.
- Скачивание по URL.
- Растеризация слайда в картинку.
- Замена результата хуком; несколько объектов хуков.
- Переименование колоды, правка её метаданных, удаление ассетов из каталога.
- Файл настроек для исполняемого файла и команды для работы с колодами: он только запускает сервер.

## Критерии приёмки

Каждый пункт — тест. Тесты инструментов идут через настоящий клиент протокола. Сценарий из второго пункта проходит в обеих эпохах протокола.

Инструменты:

- `tools/list` возвращает двенадцать инструментов; у каждого есть `title`, описание, схема входа с `additionalProperties: false` и аннотации из таблицы; у всех, кроме `slide_render`, есть `outputSchema`. Отключённый инструмент в списке отсутствует, а его вызов — ошибка протокола.
- В опубликованных схемах нет `\p{` и границ безопасного целого; каждый образец из них компилируется как регулярное выражение без флага Unicode. Описания и инструкции не называют отключённых инструментов; без рабочей области описания `deck_import`, `asset_add` и `deck_export` не предлагают ссылок на файлы, а схемы не объявляют `file`; с отключёнными инструментами файлов инструкции не обещают ни экспорта, ни загрузки.
- `slide_render` с асинхронным `assetUrl` подставляет его адреса и вызывает его по разу на картинку.
- Сценарий «`deck_create`, `deck_apply` с примером из [04-semantic.md](04-semantic.md#пример) без слайда с диаграммой, `deck_outline`, `deck_export`» проходит без ошибок и предупреждений; экспортированный файл импортируется ядром обратно в ту же колоду без меток происхождения.
- Успешный результат каждого инструмента с `outputSchema` проходит её проверку, а текстовый блок равен сериализованному `structuredContent`.
- Неизвестный ключ верхнего уровня в аргументах любого инструмента — `mcp/invalid-arguments` с путём до ключа.
- Для каждого кода реестра `mcp/` есть тест, который его вызывает. Таблица реестра в этом файле совпадает с реестром в коде.
- Пакет с ошибкой в последней операции возвращает `mcp/operation-failed` с диагностикой ядра и путём от массива `ops`; ревизия и колода не меняются. Операция с неизвестным именем даёт тот же код, а не `mcp/invalid-arguments`.
- `deck_create` с отклонённым пакетом не создаёт колоду. `deck_create` с неизвестным шаблоном — `mcp/template-not-found`.
- `deck_apply` с устаревшей `expectedRevision` возвращает `mcp/revision-conflict` с текущей ревизией и при невалидном пакете. Конфликт, о котором сообщило хранилище, даёт тот же код.
- Пакет, не меняющий колоду, возвращает `changed: false` и ту же ревизию и не вызывает `onDeckChange`.
- Два одновременных `deck_apply` к одной колоде без `expectedRevision` применяются оба; события `onDeckChange` приходят в порядке ревизий.
- `deck_apply` возвращает outline добавленных и изменённых слайдов в порядке колоды и идентификаторы удалённых. Результат пакета из 1000 `addSlide` при малом `maxResultChars` — успех с заполненными полями `…Omitted`, а не ошибка.
- Колода с `deck.template`, которого нет на сервере: семантическая операция возвращает `op/template-required`, каноническая применяется.
- `deck_outline` колоды, чей outline длиннее `maxResultChars`, возвращает страницу с `nextOffset`; обход по страницам даёт все слайды по одному разу; `assets` страницы содержит только ассеты её слайдов; слайд, не помещающийся один, приходит как `{ id, omitted: true }`.
- `deck_list` не возвращает колоды, для которых `authorize` отказал в `deck:read`, и добирает страницу следующими страницами хранилища.
- `deck_delete` удаляет колоду вместе с ассетами и вызывает `onDeckChange` с `before`.
- Результат с числом диагностик больше `maxDiagnostics` содержит сначала ошибки, затем предупреждения, затем сведения, и `diagnosticsOmitted`.
- `asset_add` файла с геометками кладёт в хранилище очищенные байты; идентификатор совпадает с тем, что вычисляют ворота ядра; повторная загрузка возвращает тот же идентификатор; при заполненном каталоге новая картинка — `mcp/limit-exceeded`.
- `assetGate` действует при импорте: картинка крупнее лимита ворот хоста заменяется заглушкой с диагностикой ядра. Ассет, принятый с повышенными лимитами `assetGate`, экспортируется.
- `deck_import` контейнера, полученного `deck_export` с `format: "lilideck"`, создаёт колоду, равную исходной. `deck_import` zip-бомбы возвращает `mcp/operation-failed` с кодом ядра группы `limit/`. Диагностика `import/internal-error` не доходит до агента: вызов завершается `mcp/internal`.
- `base64` с пробелом или недопустимым символом — `mcp/invalid-arguments`; больше `maxInlineBytes` — `mcp/limit-exceeded`; оба аргумента `file` и `base64` или ни одного — `mcp/invalid-arguments`.
- `deck_export` без рабочей области возвращает блок `resource` с байтами файла и `delivery: "inline"`; с рабочей областью — `delivery: "workspace"` и `file`, по которому `deck_import` читает этот файл. Два экспорта одной ревизии дают одинаковые байты.
- Имя экспорта: кириллическое название даёт кириллическое имя по умолчанию; имя с разделителем, с точкой в начале, `NUL`, `NUL.x`, `COM¹` и имя длиннее 200 байт — `mcp/invalid-arguments`; название из 100 иероглифов даёт имя по умолчанию не длиннее 200 байт; имя с расширением формата не получает его дважды.
- `base64` размером в `maxInlineBytes` принимается: проверка строки линейна.
- `slide_get` и `slide_render` неизвестного слайда — `mcp/slide-not-found`. `slide_render` возвращает строку `renderSlide`; с `assetUrl` в ней адреса хоста.

Конвейер, авторизация, хуки:

- `authenticate`, вернувший `null`, — `mcp/unauthenticated`, и ни `authorize`, ни `beforeTool`, ни обработчик не вызваны; запрос `tools/list` при этом — ошибка протокола с `data.code`.
- Отказ `authorize` — `mcp/forbidden`, и обработчик не вызван; для несуществующей колоды при отказе `authorize` возвращается `mcp/forbidden`, а не `mcp/deck-not-found`. `authorize` получает аргументы вызова, включая `file`.
- Без `authorize` действует `ownerPolicy`: второй субъект не видит колоду первого в `deck_list`, получает `mcp/forbidden` на её чтение, изменение, экспорт и удаление и тот же ответ на несуществующий идентификатор. Сообщение отказа называет `deck_list`.
- Изменение вложенного значения `claims` внутри хука не видно следующим обратным вызовам; порча объекта сигнала внутри `afterTool` не мешает клиенту получить ответ.
- Обработчик `abort`, оставленный хостом на сигнале, не мешает освободить память вызова после отмены без причины.
- Обратные вызовы — методы объекта хоста: хуки и `auth`, переданные экземпляром класса с состоянием в `this`, работают; функция `authorize`, объявленная через `function`, не получает в `this` настроек сервера. `beforeTool` получает сводку колоды.
- Без `logger` сбой обратного вызова пишется в `console.error` вместе с `errorId`.
- Непонятные ответы обратных вызовов — `mcp/internal`, и обработчик не вызван: `authorize` вернул `undefined`, строку, `{ allow: "yes" }`; `authenticate` вернул `{}` и `{ id: "" }`; `beforeTool` вернул строку. `beforeTool`, вернувший `{ deny: "" }`, отклоняет вызов.
- Исключение, не являющееся `ToolError`, из `authenticate`, `authorize` и `beforeTool` даёт `mcp/internal` без текста исключения; `onError` получает исключение и тот же `errorId`. `ToolError` из них возвращается агенту со своим кодом, в том числе с кодом `host/…`.
- `ToolError` хоста с кодом `mcp/internal`, с несериализуемым `data` (BigInt, цикл, геттер с исключением) и с `diagnostics` не того вида даёт `mcp/internal` без своего текста; `afterTool` при этом вызван.
- Пустой `deny` даёт сообщение «The host rejected the call.». Идентификатор субъекта длиннее 200 символов — `mcp/internal`.
- Исключение `head` для колоды, которую `authorize` запрещает, даёт `mcp/forbidden`; для разрешённой — `mcp/internal`.
- `beforeTool`, заменивший `deckId`, приводит к повторной авторизации для новой колоды: при отказе обработчик не вызван. Попытка изменить `event.args` на месте не меняет аргументов обработчика. Аргументы хука, не прошедшие схему, — `mcp/internal`. `deny` даёт `mcp/hook-rejected`.
- `afterTool` вызывается один раз на вызов с исходом и длительностью — для успеха, для ошибки обработчика и для вызова, отклонённого на шагах аутентификации, проверки аргументов, авторизации и хука. Правка `outcome` внутри `afterTool` не меняет результат, который получает клиент.
- Нарушение правила «ровно одно из `file` и `base64`» отклоняется до вызова `authorize`.
- Результат с ошибкой и длинным списком диагностик укладывается в `maxResultChars`; укладывается и ошибка с длинным значением из аргументов.
- Исключение наблюдателей `afterTool`, `onDeckChange`, `onExport` не меняет результат вызова и доходит до `onError`.
- Запрос, отменённый во время `beforeTool`, не запускает обработчик; `afterTool` видит `mcp/cancelled`.
- Сбой после записи в хранилище возвращает `mcp/internal` с `data.committed: true`, `deckId` и `revision`.

Хранилища и рабочая область:

- Общий набор тестов контракта проходит для хранилища в памяти и на диске: создание с ассетами, сводка, чтение, сравнение с обменом, конфликт, удаление вместе с ассетами, список с курсором, каталог ассетов.
- Хранилище, нарушившее контракт (чужой идентификатор в ответе, ревизия не на 1 больше, дата без времени, неверные метаданные ассета), даёт `mcp/internal`, а не `mcp/operation-failed`.
- Хранилище на диске не обращается к диску для идентификатора не своего вида: запись, подложенная по такому пути, не читается ни одним методом.
- Курсор встроенных хранилищ не содержит ни идентификатора, ни времени создания, ни номера колоды; курсор, которого хранилище не выдавало, и курсор другого субъекта отклоняются; сколько бы курсоров ни запросил один субъект, курсор другого остаётся действительным.
- Хранилище на диске не удаляет из своего каталога чужие записи с похожими именами и свежие временные каталоги; два экземпляра на одном каталоге, создающие колоды одновременно, не мешают друг другу. Субъект, которому `authorize` запретил все колоды страницы, не узнаёт из `nextCursor` ничего о них.
- Именованный канал в рабочей области не читается и не блокирует чтение.
- Файловая рабочая область отклоняет `../x`, путь в соседний каталог с тем же началом имени, абсолютный путь, символическую ссылку наружу, каталог и файл больше лимита. `write` без `overwrite` не трогает существующий файл с другим содержимым и принимает повторную запись тех же байтов.
- Параметры: неизвестный ключ, невалидный шаблон, повтор имени шаблона, шаблон с картинкой, неизвестный инструмент в `disabledTools`, нечисловой лимит — `TypeError` при создании.

Транспорты:

- HTTP: `createHttpHandler` без `authenticate` и без `allowAnonymous` бросает `TypeError`; `oauth` без `authenticate` — тоже. Поле, дописанное к экземпляру снаружи, этого не меняет: экземпляр заморожен.
- `createNodeListener` обслуживает запросы на сервере `node:http`, созданном хостом. Запрос, тело которого прочитано до моста, получает `500` и сообщение в `onError`. Запросы обслуживаются и при замороженном `console`.
- Ответ на вызов инструмента в эпохе 2026 — `application/json`, а не поток.
- Собранный пакет: `createHttpHandler` из `lilideck-mcp/http` принимает экземпляр из `lilideck-mcp`, а `ToolError` из корневой точки входа распознаётся сервером, запущенным через `lilideck-mcp/node`.
- HTTP: чужой `Host` — `403`; чужой `Origin` и `Origin: null` — `403`; неизвестный путь — `404`; `GET`, `OPTIONS` и `TRACE` — `405`; тело больше лимита — `413`; тело `null` и массив — `400`; два запроса подряд обслуживаются без сессии; заголовки запроса доходят до `authenticate`.
- Тело больше лимита, досланное клиентом целиком по частям без заголовка длины, получает `413` и не вызывает необработанного исключения в процессе.
- OAuth: запрос без токена — `401` с `resource_metadata`; токен без срока, просроченный и выпущенный для другого ресурса — `401`; без требуемых прав — `403`; ответ верификатора с правами строкой или с бесконечным сроком — `500`; документ RFC 9728 отдаётся без токена; сведения о принятом токене доходят до `authenticate`; два субъекта одного клиента OAuth не видят колод друг друга.
- `serveHttp` по умолчанию слушает локальный адрес; для другого адреса без `allowedHosts` — `TypeError`.
- Командная строка: неизвестный флаг, `--transport http` без `--allow-anonymous` и `--data` внутри `--workspace` — код выхода 2 и сообщение в поток ошибок. Журнал командной строки содержит текст исключения рядом с `errorId`.
- Сквозной тест: собранный исполняемый файл, запущенный с `--workspace`, отвечает клиенту stdio на `tools/list`, создаёт колоду, экспортирует её, и файл pptx лежит в рабочей области; в стандартном выводе процесса нет ничего, кроме сообщений протокола.

Сборка:

- Линтер отклоняет импорт модуля Node вне `src/node/`, в том числе динамический и через `globalThis.process`, импорт `lilideck-mcp/node` из изоморфного кода и импорт внутренних модулей ядра в пакете.
- Сборки точек входа `lilideck-mcp` и `lilideck-mcp/http` не содержат импортов `node:`; пакет импортируется в Node 22 через каждую точку входа.
