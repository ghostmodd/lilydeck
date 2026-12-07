# lilideck core: module contracts

Normative summary of module boundaries in `packages/core`. The spec in
[`docs/spec/`](../../docs/spec/README.md) is the source of truth; this file only says
where each rule lives in code. Implementation decisions: `docs/spec/decisions.md`, section «Решения реализации» (I1 and later).

## Global invariants

- **Never throw on input.** Public functions return `Result<T>`
  (`src/diagnostics/types.ts`). A thrown exception means a caller bug, a host bug (a
  callback breaking its contract) or a library defect (10-diagnostics, "Правила").
- **One convention for options** (`schema/options.ts`; B1, B2). Applies to `importPptx`,
  `unpackBundle`, `packBundle`, `exportPptx`, `admitAsset`, `createMemoryAssetStore`,
  `apply` (`context`) and `renderSlide`:
  - the options argument is `undefined` (all defaults) or a non-array object. `null`, an
    array or a primitive is a wrong argument type: `TypeError` (synchronous functions
    throw, async ones reject; 10 "Правила");
  - the contents are input, parsed by a strict Zod schema (`parseOptions`): unknown key
    `schema/unknown-field`, wrong type `schema/invalid-type` (host objects and callbacks
    included: `store`, `signal`, `processor`, `measurer`, `assetUrl` are checked by shape),
    bad value `schema/invalid-value`; paths into the options object, `data.source =
"options"` (I28). A field set to `undefined` is absent. Limit fields then go through
    `parseLimits` (I93). Options are checked before anything else is done;
  - a function without a `Result` throws `TypeError` listing those problems
    (`requireOptions`: `renderSlide`). `createMemoryAssetStore` throws only for a
    non-object; the contents are the gate's options, reported by every `put`.
- **Host callbacks** (B3) are host code, not input. Contracts: `TextMeasurer` synchronous
  and pure, `width` a finite number ≥ 0, `knows` a boolean (checked by `checkedMeasurer`,
  a violation is `TypeError`); `assetUrl` synchronous, a result that is not an allowed URL
  draws the placeholder; `ImageProcessor.convert` returns PNG/JPEG/GIF bytes or
  `undefined`, the result passes the gate again; `AssetStore` methods follow
  `assets/types.ts`. An exception thrown by a callback propagates (I82) — except where
  the function reads untrusted data and already reports host failures: `importPptx`,
  `unpackBundle` (`import/internal-error`, I81) and the gate (a throwing processor is a
  failed conversion).
- **Preconditions without `Result`** (B4, I101, I105): `outline` and `normalize` expect a
  deck that passed `validate`; a value that is not a deck at all throws `TypeError`, other
  invalid input gives an unspecified result.
- **Positional arguments are checked first** (I105): bytes that are not a `Uint8Array`
  (`importPptx`, `unpackBundle`, `admitAsset`) and a store that is not an `AssetStore`
  (`exportPptx`, `packBundle`, via `requireStore` in `schema/options.ts`) throw
  `TypeError` before any work.
- **`ok` iff no error.** `ok: false` exactly when a diagnostic has severity `error`.
  Build results with `createSink().result(value)` or `toResult(value, diagnostics)`;
  `ok()` and `fail()` throw if the invariant would break.
- **No input-sized spread into a call** (N1). Past ~120k arguments V8 throws `RangeError`,
  so a public function would throw. The sink takes one diagnostic (`push(d)`) or any
  number with a loop (`pushAll(iterable)`); the same holds for `Math.max(...)`,
  `String.fromCharCode(...)` and array `push(...)` over input-sized arrays.
- **Codes only from the registry.** `src/diagnostics/codes.ts` is the single registry;
  `diagnostic(code, …)` takes the severity from it. A new code goes into
  `docs/spec/10-diagnostics.md` first; `pnpm check:diagnostics` compares both.
- **Paths are JSON Pointers** (`pointer()`, `appendPointer()`); every `schema/*` and
  `op/*` error has one.
- **Types come from Zod.** No hand-written type duplicates a schema. Unknown field =
  `schema/unknown-field` (strict objects everywhere).
- **Determinism.** `normalize`, `outline`, `apply`, `renderSlide`, `exportPptx` are pure;
  no global mutable state; export is byte-reproducible.
- **Isomorphism.** No Node modules, `Buffer`, `process` in `src/`; binary data is
  `Uint8Array`; hashing via Web Crypto. Enforced by ESLint and by `types: []` in
  `tsconfig.json`.
- **One place per constant.** Each constant has exactly one home:
  - schema ranges and precision: `schema/limits.ts` (`LIMITS`, `PRECISION`);
  - protective-layer limits that hosts may override (zip, XML, JSON, import) with their
    defaults and the strict option parser: `schema/limit_options.ts` (I93, I94);
  - asset gate limits: `assets/limits.ts` (`DEFAULT_ASSET_LIMITS`); internal work caps of
    the walkers: `assets/format.ts` (`MAX_BLOCKS`), `assets/exif.ts` (`MAX_EXIF_WORK`);
  - group nesting cap and abort granularity of the import walk: `import/slide.ts`
    (`MAX_GROUP_DEPTH`, `NODES_PER_YIELD`), `import/session.ts` (`WORK_UNITS_PER_YIELD`);
  - zip ratio check threshold: `internal/zip/extract.ts` (`RATIO_CHECK_AFTER`, 08);
  - export options defaults: `export/options.ts` (`MAX_TITLE_LENGTH`, `DEFAULT_TIMESTAMP`);
    first slide id of `presentation.xml`: `export/skeleton.ts` (`FIRST_SLIDE_ID`);
  - operation batch size: `semantic/ops/schema.ts` (`MAX_OPS`); template limits:
    `semantic/slots/contract.ts` (`TEMPLATE_LIMITS`);
  - format version: `schema/version.ts` (`FORMAT_VERSION`); field defaults: on the schema
    field (`withDefault`); text layout: `TEXT_LAYOUT` in `schema/text.ts`; numbering:
    `schema/numbering.ts`; units: `internal/units.ts`; OOXML vocabulary and enum tables:
    `internal/ooxml/` (I73); URL and font-name rules: `schema/primitives.ts` (I75).

## Dependency rules

Enforced by `eslint.config.ts`, proven by `test/node/lint_rules.test.ts`
(13-repo, "Правила зависимостей").

| Module                                                                                                                                                                                                                                                                                                                                 | May import                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| root: `schema/`, `diagnostics/`, `assets/`, `internal/inline_markdown/`, `internal/units.ts`, `internal/crc32.ts`, `internal/macrotask.ts`, `internal/ooxml/`, `features/index.ts`, `features/contract.ts`, `features/*/schema.ts`, `features/*/outline.ts`, `validate.ts`, `normalize.ts`, `outline.ts`, `create_deck.ts`, `index.ts` | root only                                                                                                                                |
| `import/`                                                                                                                                                                                                                                                                                                                              | root, `internal/zip`, `internal/xml`, `features/*/import.ts`                                                                             |
| `export/`                                                                                                                                                                                                                                                                                                                              | root, `internal/zip`, `internal/xml`, `features/*/export.ts`                                                                             |
| `render/`                                                                                                                                                                                                                                                                                                                              | root, `features/*/render.ts`                                                                                                             |
| `semantic/`                                                                                                                                                                                                                                                                                                                            | root                                                                                                                                     |
| `bundle/`                                                                                                                                                                                                                                                                                                                              | root, `internal/zip`                                                                                                                     |
| `features/*/import.ts`                                                                                                                                                                                                                                                                                                                 | root, own `schema.ts`, `internal/xml`, `import/contract.ts`                                                                              |
| `features/*/export.ts`                                                                                                                                                                                                                                                                                                                 | root, own `schema.ts`, `internal/xml`, `export/contract.ts` (types and the DrawingML writers it re-exports; nothing else from `export/`) |
| `features/*/render.ts`                                                                                                                                                                                                                                                                                                                 | root, own `schema.ts`, `render/contract.ts`                                                                                              |
| `internal/zip`                                                                                                                                                                                                                                                                                                                         | root, `fflate` (deflate/inflate streams only)                                                                                            |
| `internal/xml`                                                                                                                                                                                                                                                                                                                         | root, `sax`                                                                                                                              |
| `apps/*`                                                                                                                                                                                                                                                                                                                               | public entry points of `lilideck` only                                                                                                   |

Imports inside `src/` are relative with an explicit `.ts` extension. `*.test.ts` under
`src/` may cross entry points but stay isomorphic (they also run in the browser).

## Entry points

| Entry                    | File                    | Public API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lilideck`               | `src/index.ts`          | Functions: `validate`, `normalize`, `createDeck`, `outline`, `createMemoryAssetStore`, `admitAsset`, `compareAssetRef`. Constants: `FORMAT_VERSION`, `LIMITS`, `PRECISION`, `DEFAULT_SLIDE_SIZE`, `TEXT_LAYOUT`, `DEFAULT_INSET`, `ELEMENT_TYPES`, `SHAPE_GEOMETRIES`, `TABLE_LIMITS`, `CHART_KINDS`, `DIAGNOSTIC_CODES`. Schemas: `DeckSchema`, `SlideSchema`, `ElementSchema`, `ShapeElementSchema`, `ImageElementSchema`, `TableElementSchema`, `TableRowSchema`, `TableCellSchema`, `TableBorderSchema`, `ChartElementSchema`, `ChartSeriesSchema`, `ChartTextStyleSchema`, `ValueScaleSchema`, `BackgroundSchema`, `SizeSchema`, `FillSchema`, `StrokeSchema`, `LinkSchema`, `TextBodySchema`, `ParagraphSchema`, `RunSchema`, `TextItemSchema`, `TextValueSchema`, `ImageValueSchema`, `ColorSchema`, `UrlSchema`, `FontNameSchema`, `LabelSchema`, `AssetIdSchema`, `AssetMetaSchema`, `SlideIdSchema`, `ElementIdSchema`. Types: inferred types (`Deck`, `Slide`, `Element`, `ShapeElement`, `ImageElement`, `TableElement`, `ChartElement`, `ChartSeries`, `ChartKind`, `ChartTextStyle`, `LegendPosition`, `NumberFormat`, `LabelPosition`, `ValueScale`, `Run`, …), `Outline` types (incl. `ChartOutline`, `ChartValue`, `ChartValueSeries`, `ChartLegend`), asset store types, `Diagnostic`, `DiagnosticCode`, `Result`, `Severity`, `CreateDeckOptions` |
| `lilideck/import`        | `src/import/index.ts`   | Runtime: `importPptx`, `DEFAULT_IMPORT_LIMITS`. Types: `ImportOptions`, `ImportLimits`, contract types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `lilideck/export`        | `src/export/index.ts`   | Runtime: `exportPptx`. Types: `ExportOptions`, contract types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `lilideck/render`        | `src/render/index.ts`   | Runtime: `renderSlide`. Types: `RenderOptions`, contract types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `lilideck/semantic`      | `src/semantic/index.ts` | Functions: `apply`, `validateTemplate`, `defaultTemplate`, `defaultMeasurer`. Constants: `MAX_OPS`, `TEMPLATE_LIMITS`. Schemas: `OpSchema`, `OpBatchSchema`, one `*OpSchema` per operation (`AddSlide`, `RemoveSlide`, `MoveSlide`, `ReplaceSlide`, `UpdateSlide`, `AddElement`, `UpdateElement`, `RemoveElement`, `SetSlot`), `NewElementSchema`, `ElementPatchSchema`, `SlotSchema`, `SlotValueSchema`, `TextSlotSchema`, `ImageSlotSchema`, `TextStyleSchema`, `TemplateSchema`, `LayoutSchema`, `ThemeSchema`, `DecorElementSchema`, `ColorRefSchema`, `FontRefSchema`. Types: `ApplyContext`, `ApplyValue`, `TextMeasurer`, `MeasureStyle`, `Created`, operation and template types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `lilideck/bundle`        | `src/bundle/index.ts`   | Runtime: `packBundle`, `unpackBundle`. Types: `PackBundleOptions`, `UnpackBundleOptions`, `BundleLimits`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `lilideck/schema/*.json` | `schema/`               | `deck-0.1.json`, `ops-0.1.json`, `template-0.1.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `lilideck/package.json`  | `package.json`          | the package manifest (tooling reads the version and `exports`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Build: `tsdown.config.ts`, one JS file and one `.d.ts` per entry. `zod` and `fflate` stay
external; `sax` is bundled into `lilideck/import`.

## Canonical model (`src/schema/`, `src/validate.ts`, `src/normalize.ts`)

- `DeckSchema` (`schema/deck.ts`) is the whole document; `ElementSchema` comes from the
  feature registry.
- Canonical annotations (`schema/meta.ts`): `precision`, `modulo`, `upperCase`,
  `default`, `ref: "asset" | "slide"`, `normalize` hook. `schema/walk.ts` walks a value
  along its schema: `normalizeBySchema` (rules 1–4, 7) and `collectReferences`.
- Building blocks for feature schemas: `pt(range)`, `decimal(precision, range)`,
  `text(max, { multiline })`, `ColorSchema`, `AssetRefSchema`, `SlideRefSchema`,
  `LabelSchema`, `withDefault(schema, value)`, `elementBaseShape`, `transformShape`,
  `FillSchema`, `StrokeSchema`, `LinkSchema`, `TextBodySchema`, `optionalOpacity()`.
- `validate(input)`: version gate → Zod (`schema/issues.ts` maps issues to codes) →
  ids, references, orphans, slots, off-slide, each feature's `check`. Returns the input
  unchanged on success.
- `normalize(deck)`: `normalizeBySchema(DeckSchema)` then manifest pruning and sorting.
- Maps keyed by untrusted strings (08 "Правила JSON-входа"): every record schema is
  `safeRecord(key, value)` (`schema/safe_record.ts`), never `z.record`. Zod drops an own
  `__proto__` key silently; `safeRecord` reports it as `schema/invalid-value` at
  `/…/__proto__` with `data.reason = "key"` (deck `assets`, op `slots`,
  `context.assets`, theme `colors`). Output maps keyed by deck strings are built with
  `Object.fromEntries` or a `Map`, never by assignment (`normalize`, `outline`,
  `normalizeBySchema`); lookups use `Object.hasOwn`, so `constructor` and other inherited
  names are never taken for entries. Labels (`slot`, `layout`, theme color names) may be
  `__proto__` or `constructor`: they are data.
- Release 0.1 subset: `SHAPE_GEOMETRIES = ["rect"]` (`features/shape/schema.ts`), stroke
  without `dash` (`StrokeSchema`). Extension points are marked in those files.
- Test support for every worker: `test/support/arbitraries.ts` (`arbDeck`, `arbRun`,
  `arbShape`, `arbImage`, …), `test/support/spec_examples.ts` (`withCurrentVersion`,
  `canonicalExampleDeck`).

## Feature contract

A feature is `src/features/<type>/` with `schema.ts`, `import.ts`, `export.ts`,
`render.ts`, `outline.ts`, `fixtures/` (at least one `*.deck.json` reference deck),
`*.test.ts`, and `docs/spec/features/<type>.md` (09, "Контракт фичи").

| Part         | Interface                                                                         | Declared in            | Registry                                           |
| ------------ | --------------------------------------------------------------------------------- | ---------------------- | -------------------------------------------------- |
| `schema.ts`  | `FeatureSchema<S>`: `type`, `schema`, `check(element, CheckContext)`              | `features/contract.ts` | `features/index.ts` → `FEATURES`                   |
| `outline.ts` | `FeatureOutliner<E, O>`: `outline(element)`                                       | `features/contract.ts` | `features/index.ts` → `FEATURES`                   |
| `import.ts`  | `FeatureImporter`: `matches(node, ctx)`, `read(node, ctx): Promise<NewElement[]>` | `import/contract.ts`   | `import/registry.ts` → `IMPORTERS` (ordered array) |
| `export.ts`  | `FeatureExporter<E>`: `write(element, ctx): XmlFragment`                          | `export/contract.ts`   | `export/registry.ts` → `EXPORTERS` (by type)       |
| `render.ts`  | `FeatureRenderer<E>`: `render(element, ctx): Html`                                | `render/contract.ts`   | `render/registry.ts` → `RENDERERS` (by type)       |

Contexts (all methods documented in the contract files):

- `CheckContext`: `deck`, `slide`, `slideIndex`, `elementIndex`, `path`. Deck-wide rules
  (ids, links, assets, slots, off-slide, orphans) belong to `validate`, not to `check`.
- `ImportContext`: `diagnostics` sink, `signal`, `resolveColor`, `resolveFont`,
  `placeholderChain`, `textLevelSources`, `relationship`, `acceptImage`, `place`, `box`,
  `link`, `themeStyle`, `claim` (I58), `tableStyle` (I112), `chartPart`, `themeAccent` (I109), `pace`, `chargeGridCells` (I120). Shared DrawingML readers come
  through `import/contract.ts` (I74), including the table cell readers `readCellText` and
  `readLine` (I112).
- `ExportContext`: `diagnostics` sink, `units`, `nextShapeId`, `hyperlink`, `slideLink`,
  `media`, `addPart`, `addBinaryPart`, `relatePart` (I130), `nextPartNumber` (I110),
  `placeholder`. The minimal SpreadsheetML workbook writer (`workbook`, `sheetRange`,
  `columnName`, `SHEET_NAME`) comes through `export/contract.ts` (I130).
- `RenderContext`: `deck`, `slide`, `assetUrl`, `escapeText`, `number`, `color`,
  `fontFamily`, `textWidth` (I118), `element`, `link`, `box`, `textBlock` (I23); untrusted-value readers
  `record`, `finite`, `opacity` come through `render/contract.ts` (I74).
- `ExportContext` shared DrawingML writers come through `export/contract.ts`, which
  re-exports them from `export/drawingml.ts` (I29, S2).

A feature never bypasses its context: no archive reads, no relationship parsing, no
markup outside the escaping functions.

**Adding a feature:** spec file and codes first; folder with all parts; one line in each
of the four registries (`FEATURES`, `IMPORTERS`, `EXPORTERS`, `RENDERERS`); the
feature's public schema and types re-exported by hand from the root `src/index.ts`
(`./features/<type>/schema.ts` and `./features/<type>/outline.ts`);
`pnpm check:features` must pass (it checks all five files). Optional, semantic layer
only: a slot kind in `SLOT_KINDS` and content checks of canonical ops in
`ELEMENT_OP_CHECKS` (`semantic/ops/element_checks.ts`, keyed by element type, no entry
for a type without checks; keys are limited to `ElementType` by TypeScript). `ElementSchema`, `Element`, `NewElement`,
`OutlineElement` and `validate` pick the feature up from `FEATURES`. If a feature needs a
change in common code, change the contract in 09 first.

## internal/zip

Generic zip reader and deterministic writer. No knowledge of pptx or `.lilideck`. Entry: `internal/zip/index.ts`. The only module that imports `fflate`, and only `Inflate` and `deflateSync` (raw DEFLATE).

### API

```ts
interface ZipLimits {
  maxFileBytes: number; // 50 MiB  -> limit/file-size
  maxEntries: number; // 5000    -> limit/entries
  maxTotalUncompressedBytes: number; // 250 MiB -> limit/uncompressed-size
  maxEntryUncompressedBytes: number; // 100 MiB -> limit/uncompressed-size
  maxCompressionRatio: number; // 100     -> limit/compression-ratio
}
const DEFAULT_ZIP_LIMITS: Readonly<ZipLimits>; // re-exported from schema/limit_options.ts

function openZip(bytes: Uint8Array, options?: { limits?: Partial<ZipLimits> }): Result<ZipArchive>;

interface ZipArchive {
  readonly entries: readonly ZipEntry[]; // central directory order
  get(name: string): ZipEntry | undefined; // lookup by partKey
  read(entry: ZipEntry, options?: ZipReadOptions): Promise<Result<Uint8Array>>;
}
interface ZipEntry {
  name: string;
  method: "store" | "deflate";
  compressedSize: number;
  declaredSize: number;
}
interface ZipReadOptions {
  signal?: AbortSignal; // -> import/aborted
  cap?: { maxBytes: number; code: DiagnosticCode }; // e.g. maxXmlPartBytes + limit/xml-size
}

function writeZip(entries: readonly ZipWriteEntry[]): Uint8Array;
interface ZipWriteEntry {
  name: string;
  data: Uint8Array;
  compress: boolean;
}
function orderEntries<T extends { name: string }>(
  entries: readonly T[],
  leading?: readonly string[],
): T[];

function partNameProblem(name: string): string | undefined; // undefined = safe
function partKey(name: string): string;
function resolvePartName(source: string, target: string): string | undefined;
function relsPartName(source: string): string; // "dir/a.xml" -> "dir/_rels/a.xml.rels", "" -> "_rels/.rels"
```

### Reader invariants

- `openZip` parses the End of Central Directory and the central directory, reads every local header and inflates nothing. The returned archive has passed every structural check below; `read` only adds content checks.
- `options.limits` goes through `parseLimits` (see "Limit options" below): an invalid value or a
  name outside `ZipLimits` is a `schema/*` error with `data.source = "options"`, possibly several.
  Callers holding a larger set pass `pickLimits(DEFAULT_ZIP_LIMITS, limits)`.
- Errors, first one wins, a single diagnostic:
  - `limit/file-size`: `bytes.length > maxFileBytes`.
  - `import/not-zip`: the file does not start with a local header or end record signature. OLE detection (`import/encrypted`) is the importer's job and must run before `openZip`.
  - `import/zip-unsupported`: ZIP64 (locator, `0xFFFF`/`0xFFFFFFFF` markers, extra field `0x0001`), multi-disk, encryption flag (bits 0 or 6, in the directory or the local header), method other than 0 and 8.
  - `limit/entries`: declared entry count `> maxEntries`; checked before the directory is parsed.
  - `import/zip-inconsistent`: end record missing or not ending exactly at end of file; directory not ending exactly at the end record; directory entry truncated or count mismatch; local header missing or past the directory; local name bytes differ from the directory; entry data overlapping the directory or another entry (`[local header, data end)` regions); two names with equal `partKey`; stored entry with compressed size different from size.
  - `import/unsafe-part-name`: name fails `partNameProblem`, non-ASCII byte without the UTF-8 flag, invalid UTF-8 with the flag.
- `read(entry)` streams the data through `Inflate` in input chunks sized to the remaining headroom (at most 16 KiB), so it never inflates more than about 1 MiB past the smallest applicable budget. It stops at once, in this order of checks after every chunk:
  - output `>` declared size: `import/zip-inconsistent`;
  - output `> maxEntryUncompressedBytes`: `limit/uncompressed-size`;
  - archive-wide inflated bytes `> maxTotalUncompressedBytes`: `limit/uncompressed-size`;
  - output `> cap.maxBytes`: `cap.code`;
  - output `> 1 MiB` and output `> maxCompressionRatio ×` consumed compressed bytes: `limit/compression-ratio`.
  - After the stream: output `!=` declared size, invalid DEFLATE data, CRC-32 mismatch: `import/zip-inconsistent`.
- The archive-wide total counts bytes actually inflated by every `read` call, including repeated and failed reads. Read each part once.
- With a `signal`, every read first yields to a macrotask (`internal/macrotask.ts`, `MessageChannel`, timer fallback) and then checks it; it yields and checks again every 8 chunks. So an abort issued between parts or during a large part lands. Result: `import/aborted`.
- `read` throws only if `entry` did not come from this archive (caller bug). Nothing else throws on any input; checked by property tests.
- Stored entries are returned as a copy, never a view of the input.

### Part names

- `partNameProblem(name)` rejects: empty; longer than 255 code points; leading `/`; a `.`, `..` or empty segment (so also a trailing `/`, i.e. directory entries); backslash; C0, DEL and C1 controls; `: * ? " < > |`; `%2F` or `%5C`; malformed percent-encoding; and the same rules again after percent-decoding.
- `partKey(name)` is the percent-decoded, lower-cased name. Archive lookup and duplicate detection use it, so `ppt/Media/Image%201.PNG` and `ppt/media/image 1.png` are the same part.
- `resolvePartName(source, target)` resolves a relationship target against the source part (`""` for package relationships). Absolute targets start at the root. Returns `undefined` for an external URI (any scheme), `#` or `?`, an empty segment, `..` above the root, or a result failing `partNameProblem`. The importer treats `undefined` and "not in archive" as an invalid relationship.
- `relsPartName(source)` is the relationship part of a part (`""` gives `_rels/.rels`); the one home of this rule for import and export.

### Writer invariants

- Deterministic: same entries in the same order give the same bytes in Node and the browser.
- Entries are written in the given order; `orderEntries(entries, leading)` gives the spec order: `leading` names first in their order, the rest ascending by UTF-16 code units (not `localeCompare`). pptx: `["[Content_Types].xml", "_rels/.rels"]`; bundle: `["deck.json"]`.
- `compress: true` is raw DEFLATE level 6, `false` is stored. DOS time 1980-01-01 00:00, version 2.0, no extra fields, no comments, no data descriptors, no ZIP64. UTF-8 flag only for non-ASCII names.
- Throws (caller bugs): a name failing `partNameProblem`, two names with equal `partKey`, 65535 or more entries, an archive over 4 GiB.

## internal/xml

Node model, strict reader over `sax`, escaping writer. Entry: `internal/xml/index.ts`. The only module that imports `sax`, and only `sax.parser` (no Node streams).

### Node model

```ts
interface XmlNode {
  readonly name: string; // qualified name as in the source: "p:sp"
  readonly attrs: Readonly<Record<string, string>>; // qualified names as in the source, document order
  readonly children: readonly XmlChild[];
  readonly scope?: XmlNsScope; // set by parseXml
}
interface XmlText {
  readonly text: string;
}
type XmlChild = XmlNode | XmlText;
interface XmlNsScope {
  readonly declarations: ReadonlyMap<string, string>; // own declarations: prefix -> URI, "" = default
  readonly parent: XmlNsScope | undefined; // scope of the nearest declaring ancestor
}
type XmlFragment = string & { readonly [brand]: true };
```

- Prefixes are kept as written, so names MUST NOT be compared literally. Use the query helpers, which match by namespace URI.
- `attrs` from `parseXml` is a null-prototype object and includes `xmlns` declarations. Prefixed attributes are matched by URI; unprefixed attributes are in no namespace.
- Adjacent text and CDATA are merged into one `XmlText`; entities and character references are decoded; whitespace is kept. Comments and processing instructions are dropped.
- `scope` is shared with the parent when the element declares no namespaces; otherwise it holds only the element's own declarations and links to the parent scope. Never a copy: memory is linear in declarations, a lookup (`resolvePrefix`, `lookupNamespace`) walks at most `maxXmlDepth` links. Hand-built nodes may omit it; then only the node's own `xmlns` attributes resolve.

### Reader

```ts
interface XmlLimits {
  maxXmlPartBytes: number; // 20 MiB -> limit/xml-size (encoded bytes, checked before decoding)
  maxXmlDepth: number; // 128    -> limit/xml-depth (root element has depth 1)
  maxXmlAttributes: number; // 256 per element, xmlns included -> limit/xml-attributes
  maxXmlNamespaceDeclarations: number; // 20 000 per part -> limit/xml-namespaces
}
const DEFAULT_XML_LIMITS: Readonly<XmlLimits>; // re-exported from schema/limit_options.ts
function parseXml(
  bytes: Uint8Array,
  options?: { limits?: Partial<XmlLimits>; part?: string },
): Result<XmlNode>;
function parseXmlAsync(
  bytes: Uint8Array,
  options?: { limits?: Partial<XmlLimits>; part?: string; signal?: AbortSignal },
): Promise<Result<XmlNode>>; // same result; yields every 8 chunks, aborted -> import/aborted
```

- `import/xml-doctype`: any `DOCTYPE`, reported at its end, or at the point where sax fails inside it. Parsing stops there, before any entity reference in the body is reached, so no DTD entity is ever expanded. Only the five XML entities and character references are accepted.
- `import/xml-malformed`: anything sax rejects in strict mode with namespaces (unbound prefixes, mismatched tags, text outside the root, invalid character references), plus: no root, more than one root, duplicate attribute (also by expanded name), invalid UTF-8/UTF-16, an XML declaration whose `encoding` disagrees with the detected encoding, and any exception sax throws.
- No buffer cap below `maxXmlPartBytes` (N2): sax 1.6.1 checks its buffers against the global `sax.MAX_BUFFER_LENGTH` (64 Ki) at the end of a write, which with chunked writing would reject any attribute value, comment, name or processing instruction longer than 64 KiB. Each parser sets its own `bufferCheckPosition` to `Infinity`, so the check never runs; the global is untouched and the part size bounds every buffer. Inherited from sax: a literal `<` inside an attribute value is accepted.
- Encoding: BOM `FE FF` / `FF FE` is UTF-16 BE/LE, otherwise UTF-8 (BOM optional). Decoding is fatal on invalid sequences, including lone surrogates. UTF-16 without a BOM fails.
- Both readers share one generator: the decoded text is written to sax in 16 Ki-character chunks. After each chunk the attributes sax has buffered for the open tag are counted, so `limit/xml-attributes` stops a huge tag at most one chunk past the limit (sax 1.6.1 checks each attribute against all earlier ones: quadratic). On each close tag the wrapper drops the closed tag's sax bindings before sax copies them (another sax quadratic). Both rely on sax internals (`attribList`, `tag.ns`); regression tests `S-H1`/`S-M2` in `limits.test.ts`.
- `options.limits` goes through `parseLimits`: an invalid value or unknown name is a `schema/*` error with `data.source = "options"`.
- `options.part` is copied to `data.part` of the diagnostic. Every result has exactly one error diagnostic on failure (except invalid options).
- Never throws on input; checked by property tests.

### Queries

`isElement(child)`, `localName(qname)`, `lookupNamespace(node, prefix)`, `namespaceOf(node)`, `is(node, ns, local)`, `elements(node)`, `child(node, ns, local)`, `children(node, ns, local)`, `attr(node, local, ns?)`, `textContent(node)`. All pure; none throws.

### Writer

```ts
function el<N extends string, A extends Readonly<Record<string, XmlAttrValue>>>(
  name: LiteralName<N>,
  attrs?: LiteralKeys<A>,
  children?: readonly XmlContent[],
): XmlFragment;
function text(value: string): XmlFragment;
function concat(parts: readonly XmlContent[]): XmlFragment;
function xmlDocument(root: XmlFragment): XmlFragment; // declaration + root
type XmlAttrValue = string | number | undefined; // undefined: attribute omitted
type XmlContent = XmlFragment | false | null | undefined; // falsy: skipped
```

- Deck data can never become markup:
  - names must have string literal types; a `string`-typed name or an attribute record with computed `string` keys does not compile;
  - names are also checked at run time against `^[A-Za-z_][\w.-]*(:[A-Za-z_][\w.-]*)?$` and throw otherwise;
  - `XmlFragment` is branded and created only by this module, so a raw string is not accepted as content.
- Escaping: text `& < > "` and `\r`; attribute values additionally `\n` as `&#10;` and `\t` as `&#9;`. So `]]>` is written as `]]&gt;`.
- A character outside the XML 1.0 `Char` production (C0 controls except tab, LF, CR; lone surrogates; U+FFFE; U+FFFF) throws: it is a validation defect. Nothing is removed or replaced. Non-finite numbers throw.
- Attributes are written in insertion order; elements without content self-close. The declaration is `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` followed by CRLF. No `DOCTYPE` is ever written.

## internal/inline_markdown

The inline Markdown subset of 04 ("Инлайн-Markdown"). Root module; used by the shape
outliner, `outline` and the text slot kind.

```ts
interface MarkdownSpan {
  text: string;
  bold: boolean;
  italic: boolean;
  url?: string;
}
function parseInlineMarkdown(source: string): MarkdownSpan[]; // parse.ts
function spansToMarkdown(spans: readonly MarkdownSpan[]): string; // serialize.ts
function runsToMarkdown(runs: readonly Run[]): string; // via runToSpan
function escapeMarkdown(text: string): string;
function escapeLinkUrl(url: string): string;
```

- Escapes: `\*`, `\[`, `\]`, `\(`, `\)`, `\\`; any other backslash is literal.
- Emphasis is a toggle model: a run of 1, 2 or 3 asterisks toggles italic, bold or both.
  Toggles of one kind pair up in order within their scope (text outside links, or one
  link text); an unpaired last toggle is a literal `*`. Runs of 4 or more are literal.
  Emphasis inside a link text adds to the emphasis around the link.
- `[text](url)` is a link only if the URL passes `UrlSchema` (`http:`, `https:`,
  `mailto:`); inside the URL `\`, `(`, `)` are escaped. Otherwise `[` is literal. No
  nested links.
- The serializer writes only the toggles whose state changes at each boundary
  (`**a***b*`), closes emphasis before `[` and drops slide links (text stays, I14).
- Round trip: `parseInlineMarkdown(spansToMarkdown(s))` equals `s` after merging equal
  neighbours and dropping empty spans (rule 7); emphasis of empty text is not expressible.
  Property-tested. The parser never throws.

## assets

Asset layer of 02-assets. Part of the root; `import/`, `export/` and `bundle/` use it
through `assets/index.ts` (internal barrel). Public from `lilideck`:
`createMemoryAssetStore`, the gate `admitAsset` and `compareAssetRef` (host stores must
call the same gate, 02 "Хранилище"; decision F2), and the types `AssetStore`, `AssetRef`,
`AssetLimits`, `AssetGateOptions`, `ImageProcessor`, `AdmittedAsset`.

### API

```ts
// assets/gate.ts
function admitAsset(
  bytes: Uint8Array,
  options?: AssetGateOptions,
): Promise<Result<{ ref: AssetRef; bytes: Uint8Array }>>; // bytes: cleaned, a new array
// assets/verify.ts
function verifyAssetBytes(
  id: string,
  meta: AssetMeta,
  bytes: Uint8Array,
  options?: { limits?: Partial<AssetLimits> },
): Promise<Diagnostic[]>; // empty = agrees
function compareAssetRef(id: string, meta: AssetMeta, computed: AssetRef): Diagnostic[];
// assets/memory_store.ts
function createMemoryAssetStore(options?: AssetGateOptions): AssetStore;
// assets/formats.ts
const IMAGE_FORMATS: readonly ImageFormat[]; // PNG, JPEG, GIF
function detectFormat(bytes: Uint8Array): ImageFormat | undefined;
function assetExtension(type: AssetMeta["type"]): "png" | "jpg" | "gif";
// assets/limits.ts
const DEFAULT_ASSET_LIMITS: Readonly<AssetLimits>; // 20 MiB, 50 000 000 px, 30 000 px
```

### Gate (`admitAsset`)

- Options (`AssetGateOptionsSchema`, strict, `processor` must have `convert`; `limits`
  through `parseLimits`) are checked first: `schema/*` with `data.source = "options"`.
- Steps in the order of 02 "Ворота"; the first error stops admission and is the only
  error: `asset/too-large` (`data.bytes`, `data.maxBytes`) → type by signature only →
  `asset/corrupt` (`data.type`, `data.problem`) → `asset/too-many-pixels` (`data.width`,
  `data.height`, limits) → cleaning → orientation → id.
- Unknown signature: with a `processor`, `convert` is called once on a copy; its result
  goes through the gate again without the processor. Success adds `asset/converted`
  (info, `data.type`) before the inner diagnostics. `undefined`, a non-`Uint8Array`, a
  thrown exception or a result that is still unsupported: `asset/unsupported-type`.
- Pixel limits are checked against the stored size and against the decoder canvas (GIF
  frames reaching past the logical screen).
- Cleaning reports `asset/metadata-removed` (info) with `data.removed`, items once each in
  order of discovery: `exif-gps`, `exif-thumbnail`, `exif` (EXIF block whose directories
  cannot be walked, removed whole), `xmp`, `xmp-extended`, `photoshop`, `mpf`,
  `trailing-data`.
- `AssetMeta.orientation` is tag `0x0112` of IFD0 of the first EXIF block (JPEG APP1
  `Exif\0`, PNG `eXIf`) if it is a SHORT with value 2–8; otherwise omitted.
- Id: first 32 lower-case hex characters of SHA-256 (Web Crypto) of the cleaned bytes.
- Idempotent: cleaned bytes pass unchanged with the same id (property-tested on corrupted
  files). The returned bytes never alias the input.
- Rejects with `TypeError` only if `bytes` is not a `Uint8Array` or `options` is not an
  object (caller bugs).

### Walkers (`assets/png/`, `assets/jpeg/`, `assets/gif/`)

One module per format implementing `ImageFormat` (`assets/format.ts`): `type`,
`extension`, `matches(bytes)`, `walk(bytes) → { ok: true, image } | { ok: false, problem }`;
`image.clean()` gives the cleaned bytes, the removed items and the orientation. A new
format is one module and one line in `IMAGE_FORMATS`. Walkers never throw on any input.

- PNG: chunks up to `IEND`; first chunk `IHDR` of 13 bytes, at least one `IDAT`, chunk
  types are four ASCII letters, lengths ≤ 2³¹ − 1. CRCs are not checked. `eXIf` is
  cleaned in place and gets a new CRC; a JPEG-style `Exif\0\0` header inside it is
  skipped. `iTXt` with keyword `XML:com.adobe.xmp` is removed. `tEXt`/`zTXt`/`iTXt` with
  the ImageMagick keyword `Raw profile type <name>` (case-insensitive) are removed for
  `exif`/`APP1` (→ `exif`), `xmp` (→ `xmp`), `iptc`/`8bim` (→ `photoshop`); `icc` and
  other names stay (S-L4).
- JPEG: segments up to `EOI`, fill bytes allowed; an `SOF` (C0–CF except C4, C8, CC)
  before the first `SOS`; at least one scan; entropy-coded data ends at the first marker
  other than `FF00` and `RSTn`. Removed: APP1 XMP and extended XMP, every APP13, APP2
  `MPF`. EXIF (APP1 `Exif\0`) is cleaned in place.
- GIF: header, logical screen, color tables, image descriptors and extensions with their
  sub-blocks up to the trailer; at least one image. Removed: application extension
  `XMP DataXMP`.
- Zero width or height is `asset/corrupt` (AssetMeta requires ≥ 1).
- More than `MAX_BLOCKS` (262 144, `assets/format.ts`) chunks, segments or blocks is
  `asset/corrupt` (`problem: "more than … segments"`), so a flood of 2-byte markers
  (standalone RSTn/TEM) cannot cost one record per two input bytes (S-L3).

### EXIF cleaning (`assets/exif.ts`)

In place, the block keeps its length: GPS links (`0x8825`) are removed from IFD0, the
GPS directory and its out-of-line values are zeroed; IFD1 with its values and its
thumbnail data (`0x0201`/`0x0202`, `0x0111`/`0x0117`) is zeroed and the IFD0 link to it
is reset. The header and IFD0 are written last, so the result is a fixed point. Every
other tag (orientation, model, date, Exif IFD, maker notes) stays.

Linear on crafted blocks (S-H2): GPS directories are deduplicated by offset (a directory
linked N times is walked once), and the walk past IFD0 has a budget `MAX_EXIF_WORK` =
4096 (a directory costs 1 + its entry count, a thumbnail offset/length list its value
count). Over budget, `cleanExif` returns `undefined` and the block is removed whole
(`exif`). Zeroed ranges are clamped, sorted and merged, so each byte is written once.

### Verification (`verifyAssetBytes`)

The bytes pass the gate with `options.limits` (default limits unless given). `exportPptx`
and `packBundle` pass their `assetLimits` option here (F5/CR1/D2): a store created with
other limits is verified with the same limits. Gate errors come back with path
`/assets/<id>`. Otherwise the result is one `asset/mismatch` (path `/assets/<id>`,
`data: { field, expected, actual }`, missing values as `null`) for the first difference
in `id`, `type`, `bytes`, `width`, `height`, `orientation`, or nothing. The bytes must
already be clean: bytes the gate would change are a mismatch of `id` (their own hash).
`compareAssetRef` is the comparison alone, for callers that ran the gate themselves.

### Memory store

`createMemoryAssetStore` throws `TypeError` at once for options that are not an object;
the contents are checked by `put`, which runs `admitAsset` with the options given at
creation and returns its diagnostics (option problems included, on every `put`);
the same bytes give the same id and are stored once. `get` returns a copy; `has`/`get`
use a `Map`, so ids like `__proto__` are simply absent.

## import

Entry `lilideck/import` (`src/import/index.ts`), 05-import.md, 08-security.md.

### API

```ts
function importPptx(
  bytes: Uint8Array,
  options?: ImportOptions,
): Promise<Result<{ deck: Deck; store: AssetStore }>>;
interface ImportOptions {
  store?: AssetStore; // default: createMemoryAssetStore()
  limits?: Partial<ImportLimits>;
  signal?: AbortSignal; // -> import/aborted
}
interface ImportLimits extends ZipLimits, XmlLimits, JsonLimits {
  maxSlides: number; // LIMITS.slides (2000) -> limit/slides
  maxElementsPerSlide: number; // LIMITS.elementsPerSlide (5000) -> limit/elements (decor and flattened groups count)
  maxGridCells: number; // 100 000 table cells and chart points per import -> limit/grid-cells (I120)
}
interface JsonLimits {
  maxJsonBytes: number; // 50 MiB, .lilideck only
  maxJsonDepth: number; // 64, .lilideck only
}
const DEFAULT_IMPORT_LIMITS: Readonly<ImportLimits>; // zip + xml + the above + DEFAULT_JSON_LIMITS
```

- Options (`ImportOptionsSchema`, strict; `store` and `signal` checked by shape; `limits`
  through `parseLimits`): `schema/*` diagnostics with `data.source = "options"` before
  anything is read; options that are not an object reject with `TypeError`.
- `signal` is observed while the import runs: a macrotask yield before each slide, every 32
  shape tree nodes (`slide.ts`), every 512 paragraphs and runs of one text body
  (`drawingml.ts`, so `readTextBody` is async), before each part read (`internal/zip`), and
  before and after each assembly step (`assignIds`, `normalize`, `validate`);
  `import/aborted`. The latency is bounded by the longest synchronous step: `normalize` or
  `validate` of the whole deck (N3).
- Never throws: input problems are diagnostics; an exception from a defect (including a
  throwing host store) becomes `import/internal-error`. Any error means no deck.
- Success: `deck` is in normal form, has `version: FORMAT_VERSION`, passes `validate`
  (its warnings, e.g. `image/distorted`, are passed through), and every asset of the
  manifest is in `store`. The diagnostics are the loss report.

### Limit options (`schema/limit_options.ts`, root)

The one home of every protective-layer default (`DEFAULT_ZIP_LIMITS`, `DEFAULT_XML_LIMITS`,
`DEFAULT_JSON_LIMITS`, `DEFAULT_IMPORT_LIMITS`; `internal/*`, `import/limits.ts` and
`bundle/limits.ts` re-export or compose them).

```ts
function parseLimits<T>(defaults: Readonly<T>, value: unknown, at?: string[]): Result<T>;
function pickLimits<T>(defaults: Readonly<T>, limits: Readonly<T>): T; // subset by the names of defaults
```

- `parseLimits`: `undefined` option or field keeps the default; every value must be a positive
  finite number; NaN, infinities, strings, zero, negatives are `schema/invalid-type` /
  `schema/invalid-value`, an unknown name `schema/unknown-field`, a non-object
  `schema/invalid-type` at `/limits`. Paths point into the options object (`/limits/<name>`),
  `data.source = "options"` (decisions I28). Used by `importPptx`, `unpackBundle`,
  `admitAsset` (so every store built on the gate), `openZip`, `parseXml`.

### Pipeline (`import_pptx.ts`)

1. `limit/file-size`; OLE signature `D0 CF 11 E0 A1 B1 1A E1` -> `import/encrypted`
   (decisions I22); `openZip` with the limits.
2. `_rels/.rels`: Strict `officeDocument` relationship or Strict root namespace ->
   `import/strict-ooxml-unsupported`; missing/broken main part, or content type other than
   pptx/ppsx/pptm main (`[Content_Types].xml`) -> `import/not-pptx`.
3. Presentation: `p:sldSz` (clamped, `import/value-clamped`), `p:sldIdLst` (count >
   `maxSlides` -> `limit/slides`), `p:defaultTextStyle`. Invalid slide relationship ->
   `import/broken-relationship`, slide skipped.
4. Each slide (`slide.ts`): layout -> master -> theme (missing: built-in defaults, one
   `import/broken-relationship` per source part and type); color map with layout and
   slide overrides; hidden -> `import/hidden-slide`; `p:timing`/`p:transition` -> one
   `import/animation-dropped`; background; shape trees of master (unless the layout or the
   slide sets `showMasterSp="0"`), layout (unless the slide does), slide, placeholders of
   master and layout skipped; notes.
5. Assembly (`ids.ts`): ids restored from `lilideck:<id>` names first come first served,
   new ids in document order after the largest restored; slide links resolved; normalize;
   `validate` failure -> `import/internal-error`.

Only allow-listed relationships are followed (`relationships.ts`); a part is inflated at
most once (`package.ts`: layouts, masters, themes cached; media cached per part, so one
gate pass and one asset per media part). Relationships to VBA, OLE/ActiveX/packages, fonts
and external targets other than hyperlinks and pictures are reported once per part
(`import/macros-dropped`, `import/embedded-object-dropped`, `import/font-embedded-dropped`,
`import/external-link-dropped`); media and external pictures are reported by the image
importer with the element.

### Shape tree walk

- `p:grpSp`: flattened (`group.ts`, flip then rotation), one info `import/group-flattened`
  per group, nesting capped at 64.
- `mc:AlternateContent`: `mc:Fallback` children, none -> `import/element-dropped`.
- `p:contentPart`, and any node no importer matches (graphic frames with tables, charts,
  SmartArt, OLE in 0.1) -> `import/element-dropped` with `data.kind`.
- Each element: `x`, `y` outside ±100000 or `w`, `h` outside [0, 100000] -> dropped with
  `import/element-dropped` (`reason: "out-of-range"`).
- Diagnostics a feature reports without `path` get the path of the first element the node
  produced (else the slide) and `data.part`; the same code twice on one node is merged
  (`data.count`).

### `ImportContext` (`session.ts`, `createContext`)

One context per shape tree node; services are scoped to the part the node comes from
(slide, layout or master relationships).

| Method                                    | Contract                                                                                                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolveColor(parent, placeholderColor?)` | color choice + modifiers -> `{ color, opacity }`, opacity in [0, 1]; `phClr` from `placeholderColor`; one `import/color-fallback` per call                                                                    |
| `resolveFont(typeface)`                   | `+mj-*`/`+mn-*` via theme, cleaned to `FontNameSchema`, Arial if empty, `import/text-degraded` when changed                                                                                                   |
| `placeholderChain(shape)`                 | `[shape, layout placeholder?, master placeholder?]` (idx, else type; `ctrTitle`=`title`, `subTitle`/`obj`=`body`)                                                                                             |
| `textLevelSources(shape, level)`          | `a:lvlNpPr`: own `a:lstStyle`, layout and master placeholders, master title/body style; non-placeholders: presentation default, then master other style (V5)                                                  |
| `relationship(id)`                        | valid relationship of the current part or undefined                                                                                                                                                           |
| `acceptImage(id)`                         | media part through `store.put`; undefined with `import/image-placeholder` (+ `import/broken-relationship`)                                                                                                    |
| `chartPart(id)`                           | `c:chartSpace` of a chart relationship of the slide part only; its own relationships never read; undefined with `import/broken-relationship`, `import/external-link-dropped` or `import/chart-dropped` (I109) |
| `themeAccent(index)`                      | `accent<(index mod 6) + 1>` of the theme; `#000000` with `import/color-fallback` when missing (I109)                                                                                                          |
| `place(box)`, `box(node)`                 | group mapping; first `a:xfrm`/`p:xfrm` along the chain, rounded to 0.01                                                                                                                                       |
| `link(hlinkClick)`                        | `{ url }` (http/https/mailto, ≤ 2048, no control chars) or `{ slide }` (`ppaction://hlinksldjump` to a deck slide); else `import/link-dropped` / `import/broken-relationship`                                 |
| `themeStyle(kind, idx)`                   | style matrix entry for `p:style` (`1…` fill/line/effect, `1001…` background fill)                                                                                                                             |
| `claim(key)`                              | first claim per slide wins (one title per slide; a second title placeholder becomes `body`)                                                                                                                   |

Shared pure helpers for feature importers (`ooxml.ts`, re-exported by `contract.ts`): `NS`,
`GRAPHIC_DATA` (from `internal/ooxml/vocabulary.ts`), `intAttr`, `boolAttr`, `firstOf`,
`nonVisual`, `nonVisualProps`, `placeholderOf`, `placeholderType`, `hasText`, `geometryOf`,
`fillElement`, `readFill`, `cleanString` + `STRING_RULES` (08 content rules,
`import/value-clamped`), `cleanFontName`, `clamp`. DrawingML readers (`drawingml.ts`, the
mirror of `export/drawingml.ts`, re-exported by `contract.ts`): `readShapeFill` (explicit
fill along the chain, else `p:style/a:fillRef`), `readStroke`, `reportEffects`,
`readTextBody` (body, paragraph and run properties through `textLevelSources`). Enum
values are read through `Map`s built by `reverseTable` from the forward tables of
`internal/ooxml/text.ts` plus import-only values (`dist`, `justLow`, `thaiDist` →
`justify`; anchor `just`, `dist` → `top`), so a value such as `constructor` is simply
unknown. Features import only `import/contract.ts`.

The link rule is `UrlSchema` itself (`session.ts`), the same as for `Link.url` of the deck
and for `href` in render. A picture part that cannot be read reports
`import/broken-relationship` (`data.target`) besides `import/image-placeholder`.

### Feature importers (`IMPORTERS = [image, shape]`)

- `image` (`features/image/import.ts`): `p:pic`, and `p:sp` without text whose own `p:spPr`
  fill is `a:blipFill`. `r:link` or external embed -> dropped with
  `import/external-link-dropped`; unusable picture -> placeholder shape (`#E4E7EB` fill,
  `#9AA5B1` stroke width 1 without dash in 0.1, alt or `Image`, Arial 12 `#52606D`
  centered); crop (negative -> 0 with `import/image-degraded`; nothing visible -> dropped),
  `a:alphaModFix` (0 -> dropped), mask ellipse, other masks/effects/frames/tiles ->
  `import/image-degraded`, media poster -> `import/media-dropped`.
- `shape` (`features/shape/import.ts`): `p:sp`; `p:cxnSp` dropped (lines are stage 5).
  Geometry other than `rect`: with text -> `rect` + `import/geometry-degraded`, without ->
  dropped. Fill/line from the chain's `p:spPr`, else `p:style` through `themeStyle`.
  `text` is present whenever the shape has a `p:txBody` (export writes a paragraph of
  empty runs as an empty `a:p`, decisions I4); "has text" for drop decisions means at
  least one `a:r`, `a:fld` or `a:br`. An empty placeholder (no characters, fill, stroke
  or own `a:xfrm`) is dropped silently. `dt`/`ftr`/`sldNum` -> `import/field-dropped`.

## export

Entry `lilideck/export` (`src/export/index.ts`): `exportPptx`, `ExportOptions`, contract types.

### API

```ts
function exportPptx(
  deck: Deck,
  store: AssetStore,
  options?: ExportOptions,
): Promise<Result<Uint8Array>>;

interface ExportOptions {
  title?: string; // single-line deck string, at most 2000 characters
  timestamp?: string; // ISO 8601 date-time with Z or offset; default "2000-01-01T00:00:00Z"
  assetLimits?: Partial<AssetLimits>; // the store's gate limits; default DEFAULT_ASSET_LIMITS
}
```

### Pipeline (`export_pptx.ts`)

1. Options (`options.ts`, `ExportOptionsSchema` through `parseOptions`; `assetLimits`
   through `parseLimits(DEFAULT_ASSET_LIMITS, …, ["assetLimits"])`): errors are `schema/*`
   with paths into the options object and `data.source = "options"`; options that are not
   an object (`null` included) reject with `TypeError`.
2. `validate(deck)`; its diagnostics (warnings too) are passed through. Any error: `ok: false`,
   no file.
3. `normalize(deck)`; everything below sees the normal form, so absent fields mean defaults.
4. Assets, sequentially in manifest order: `store.get(id)`; `undefined` is `asset/missing`
   (path `/assets/<id>`); otherwise `verifyAssetBytes` with `assetLimits` (`asset/mismatch`,
   gate errors). Any
   error: no file. A throwing store is a host bug and rejects the promise.
5. Parts, then `PackageWriter.toZip()`: `[Content_Types].xml` and `_rels/.rels` first, the
   rest by `orderEntries`; XML deflated, media stored. No clock, no randomness: equal
   arguments give equal bytes in Node and the browser (digests pinned in
   `export_pptx.test.ts`, which runs in both projects).

### Package (`skeleton.ts`, `slide.ts`, `ooxml.ts`)

- Exactly the parts of 06 "Каркас пакета"; `ooxml.ts` holds the part names and re-exports
  the namespaces, content types and relationship types of `internal/ooxml/vocabulary.ts`
  and `relsPartName` of `internal/zip`. Media: `ppt/media/<AssetId>.<png|jpeg|gif>`, one per
  manifest asset, bytes from the store unchanged. Notes slides are numbered like their
  slide (`notesSlide<N>` for `slide<N>`); notes master and `theme2.xml` only when some slide
  has notes.
- Relationship ids: `rId1…` in first-use order per part, same type and target → same id
  (`Relationships`). Presentation: master, slides, notes master, theme. Slide: layout,
  notes, background picture, then element resources in document order.
- Static parts are built with the XML writer; ECMA-376 child order. Layout `lilideck`: title
  placeholder plus `K` body placeholders (idx 1…K), `K` = most body placeholders requested
  on one slide (at least 1); it is written after the slides, so `K` comes from
  `ExportContext.placeholder` calls, not from element types. Master and layout
  placeholders use the 960×540 frames of the default template.
- Slide: `p:bg/p:bgPr` (solid fill, or stretched `a:blipFill`), `p:spTree` (root id 1,
  elements through `EXPORTERS`), `p:clrMapOvr/a:masterClrMapping`. `cSld/@name` and
  object names are `lilideck:<id>` (`objectName`).
- Notes: one `a:p` per `\n`-separated line, an empty line is an empty `a:p`; text as is
  (tabs and edge spaces kept).

### ExportContext (`slide_context.ts`)

One `SlideContext` per slide part. It owns the slide relationships and the counters;
package state (media part names, slide numbers, `PackageWriter`) comes in as
`SlidePackage`.

- `nextShapeId()`: 2, 3, … per slide.
- `hyperlink(url)`: checks the URL again with `UrlSchema` (throws on failure: a validation
  defect), external relationship.
- `slideLink(id)`: relationship to `slide<N>.xml`; `media(assetId)`: relationship to the
  asset's media part. Unknown ids throw (validation defect).
- `addPart({ name, contentType, relationshipType, content })`: `content` is the root
  element, the declaration is added; duplicate names throw.
- `nextPartNumber(kind)`: package-wide counter per kind, 1, 2, … in deck order
  (`ppt/charts/chart<N>.xml`, I110).
- `placeholder("title")` is `{ type: "title", idx: 0 }` (no `@idx` written);
  `placeholder("body")` returns idx 1, 2, … in call order on the slide.

### DrawingML writers (`drawingml.ts`)

Shared by feature exporters, which reach them only through the re-exports of
`export/contract.ts` (nothing else from `export/`; lint rule, S2): `objectName`, `hexColor`, `solidFill`,
`fillProperties` (`a:solidFill` or `a:noFill`), `lineProperties` (`a:ln` with fill and
`a:prstDash`, or `a:ln/a:noFill`; `DASH_PRESETS` lookup), `transform` (`a:xfrm`),
`presetGeometry`, `hyperlinkClick` (with the `hlinkClr` `tx` extension), `bodyProperties`
(`a:bodyPr` with `a:noAutofit`), `paragraphs` (`a:p` with explicit `a:pPr`, runs, `a:br`
per `\n`, `a:endParaRPr` = last run's properties including its link). Every enumeration is
mapped by a table (`TEXT_ANCHOR`, `PARAGRAPH_ALIGN`, `LIST_AUTONUMBER` from
`internal/ooxml/text.ts`, shared with import; `LIST_BULLET`, `DASH_PRESETS`, feature
`GEOMETRY_PRESETS`, `MASK_PRESETS`).

### Features

- `features/shape/export.ts`: `p:sp`; role → `p:ph`; fill and outline always explicit; no
  `p:style`; `p:txBody` only with text. `GEOMETRY_PRESETS` has `rect` only (stage 5 adds
  rows and `p:cxnSp` for `line`).
- `features/image/export.ts`: `p:pic`; `descr` = alt; link in `p:cNvPr`; `a:alphaModFix`
  only below opacity 1; `a:srcRect` with all four sides when cropped, empty otherwise;
  `a:stretch/a:fillRect`; mask through `MASK_PRESETS`.

### Tests and tools

- `src/export/export_pptx.test.ts`, `src/features/{shape,image}/export.test.ts` (Node and
  browser). Test support: `test/support/pptx.ts` (`readPackage`, `partText`, `partXml`),
  `test/support/png.ts` (`makePng`, `FIXTURE_PICTURES`), `test/support/export.ts`
  (`storeWith`, `fixtureStore`, `withRealAssets`, `POOL_PICTURES`).
- `pnpm visual:cases` (`scripts/export_visual_cases.ts`) exports every
  `features/*/fixtures/*.deck.json` with the image files next to it into
  `tools/visual/cases/<feature>-<name>.pptx`; decks whose only errors are `asset/missing`
  are skipped. Then `pnpm test:visual`. Scripts that import `internal/xml` run with
  `node --experimental-transform-types` (parameter properties in `parse_xml.ts`).

## render

```ts
function renderSlide(deck: Deck, slideId: string, options?: RenderOptions): string; // RangeError: unknown slide
interface RenderOptions {
  assetUrl?: (id: string, meta: AssetMeta) => string | undefined;
}
```

- Options are checked first (`RenderOptionsSchema` through `requireOptions`): no `Result`,
  so a non-object, an unknown key or an `assetUrl` that is not a function throws
  `TypeError` naming the option (`renderSlide: invalid options: options/<key>: …`).
- `assetUrl` is called synchronously for assets in the manifest; a result that is not an
  allowed URL draws the placeholder; an exception propagates (host bug).

| File                     | Role                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `render/render_slide.ts` | root box, background (color or first-child `<img>`), dispatch through `RENDERERS`        |
| `render/context.ts`      | `createRenderContext`: sanitizing readers, links, element box, shared `TextBody` layout  |
| `render/html.ts`         | safe HTML builder and the whitelists (tags, attributes, CSS properties, URL schemes)     |
| `render/read.ts`         | `record`, `finite`, `opacity`: readers of values of any run-time type                    |
| `render/contract.ts`     | `RenderContext`, `FeatureRenderer<E>`, `Html`, `Rect`, `BoxSource`; re-exports `read.ts` |
| `render/registry.ts`     | `RENDERERS`, total over `ElementType`                                                    |
| `schema/numbering.ts`    | `listNumbers(paragraphs)`, `listLevel(level)`: the 01 numbering rule (root, reusable)    |
| `features/*/render.ts`   | `shapeRenderer` (+ `SHAPE_GEOMETRY` table), `imageRenderer` (+ `IMAGE_PLACEHOLDER`)      |

- **The deck is untrusted** (07): `Deck` is only a type. Every reader accepts any run-time
  type and never throws; the only exceptions are `RangeError` for an unknown slide id and
  `TypeError` for invalid options.
  Elements of an unknown `type` are skipped. Non-finite numbers → `0`; colors re-checked by
  `ColorSchema` → `#000000`; fonts by `FontNameSchema` → `Arial`, always quoted; enums go
  through tables (own keys only); link URLs by `UrlSchema`; slide links by the id pattern.
- **Markup only from `html.ts`.** `Html` is a branded string; `FeatureRenderer.render`
  returns `Html`, so a renderer cannot return hand-made markup. Tag, attribute and CSS
  property names are literal unions (a `string` name or computed key does not compile) and
  are re-checked at run time; a miss throws `HtmlBuilderError` (a library defect). Values:
  text and attributes escape `& < > " '`, attributes are double-quoted; CSS string values
  must match a narrow character set and use only `rotate()`, `scale()`, `rgba()`; `href`
  must pass `UrlSchema` (the deck rule: `http:`/`https:`/`mailto:`, ≤ 2048, no control
  characters), `src` `blob:`/`http(s):`/`data:image/(png|jpeg|gif)`. Feature renderers read
  untrusted values with `record`, `finite`, `opacity` from `render/contract.ts`; markup
  values are escaped by `element`, so the context has no separate attribute escaper.
- **`assetUrl`** is called only for an id with the asset-id pattern that is an own key of
  the manifest; a result with another scheme draws the placeholder. Without `assetUrl` the
  output has no `src` at all.
- **Layout:** every element is `context.box(...)`: absolute, points, `transform: rotate()
scale()` around the center only when rotated or flipped; no `z-index`, no `<style>`.
  `context.textBlock(body, area, style)` is the single `TextBody` layout (flex column,
  padding = inset, `<p>` with `line-height = lineSpacing × 1.2`, `pre-wrap`/`pre`, markers in
  a `LIST_INDENT` inline block with `margin-left: -LIST_INDENT`, `<br>` for an empty or
  `\n`-terminated paragraph); table cells reuse it.
- **Shape geometry:** `SHAPE_GEOMETRY: { [G in Geometry]: { outline, textArea } }`; stage 5
  adds a row per new geometry (the type forces it). Unknown geometry in an invalid deck
  falls back to `rect`. Stroke `dash` (stage 5) would map to `stroke-dasharray` here.
- **Determinism:** numbers are rounded to 6 decimals and clamped to ±1e9 before
  `String()`; the reference output hash is pinned in `render/render.test.ts`, which runs
  in Node and Chromium.
- **Tests:** `render/*.test.ts`, `features/*/render.test.ts`, `schema/numbering.test.ts`;
  fuzz `test/fuzz/render.fuzz.test.ts`; browser-only `test/browser/render_csp.test.ts`
  (meta-CSP iframe + `securitypolicyviolation`) and `render_visual.test.ts`
  (`toMatchScreenshot`, per-platform references, skipped where none exist). Shared checker:
  `test/support/html_safety.ts` (parse5); hostile inputs: `test/support/hostile.ts`.

## semantic

Entry `semantic/index.ts` (`lilideck/semantic`); `outline` lives at the root
(`src/outline.ts`, exported from `lilideck`). 03-template.md, 04-semantic.md. Imports
root modules only.

### API

```ts
function apply(deck: Deck, ops: readonly Op[], context?: ApplyContext): Result<ApplyValue>;
interface ApplyContext {
  template?: Template;
  assets?: Record<AssetId, AssetMeta>;
  measurer?: TextMeasurer;
}
interface ApplyValue {
  deck: Deck;
  created: { op: number; slide?: SlideId; elements: ElementId[] }[];
}
function validateTemplate(input: unknown): Result<Template>;
const defaultTemplate: Template; // deep-frozen; clone to derive a template
interface TextMeasurer {
  width(text: string, style: MeasureStyle): number;
  knows(font: string): boolean;
}
const defaultMeasurer: TextMeasurer;
function outline(deck: Deck): Outline; // root entry point
```

Also exported: `OpSchema`, `OpBatchSchema`, one schema per operation, `NewElementSchema`,
`ElementPatchSchema`, `MAX_OPS`; `TemplateSchema`, `ThemeSchema`, `LayoutSchema`,
`SlotSchema`, `TextSlotSchema`, `ImageSlotSchema`, `TextStyleSchema`,
`DecorElementSchema`, `ColorRefSchema`, `FontRefSchema`, `SlotValueSchema`,
`TEMPLATE_LIMITS`, and their inferred types (`Op`, `AddSlideOp`, …, `Template`,
`Layout`, `Slot`, `SlotValue`, `DecorElement`, `MeasureStyle`, …).

### Layout of the module

| File                                                                 | Role                                                                                                                                                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apply.ts`                                                           | input checks, op loop, final `normalize` + `validate`                                                                                                                                                    |
| `batch.ts`                                                           | `Batch`: working copy, sink, lookups, template use, `finish`; holds the three services below                                                                                                             |
| `id_issuer.ts`                                                       | `IdIssuer` (`batch.ids`): next slide/element id, ids issued in the batch are not addressable                                                                                                             |
| `asset_resolver.ts`                                                  | `AssetResolver` (`batch.assets`): `meta(id, path)` manifest → `context.assets`, `refs(element, path)`                                                                                                    |
| `text_fitter.ts`                                                     | `TextFitter` (`batch.text`): `fit(body, box, fit, path)`, unknown-font report once per batch                                                                                                             |
| `ops/schema.ts`                                                      | Zod schemas of the nine operations; source of `ops-<version>.json`                                                                                                                                       |
| `ops/index.ts`                                                       | `OP_HANDLERS` registry: one handler per `op`                                                                                                                                                             |
| `ops/slides.ts`, `set_slot.ts`, `elements.ts`                        | handlers                                                                                                                                                                                                 |
| `ops/build_slide.ts`                                                 | slide from a layout: background, decor, slots                                                                                                                                                            |
| `ops/element_checks.ts`                                              | `ELEMENT_OP_CHECKS`: optional per-type registry (09 "Реестры") of content checks of `addElement`/`updateElement`                                                                                         |
| `slots/contract.ts`                                                  | `SlotKind` contract, `SlotContext`, `TEMPLATE_LIMITS`                                                                                                                                                    |
| `slots/index.ts`                                                     | `SLOT_KINDS` registry (`text`, `image`), `SlotSchema`, `SlotValueSchema`                                                                                                                                 |
| `slots/text.ts`, `image.ts`                                          | slot kinds; `image_placement.ts`: contain/cover + EXIF orientation                                                                                                                                       |
| `template/schema.ts`                                                 | template schemas; decor = feature schemas with theme references                                                                                                                                          |
| `template/refs.ts`                                                   | `ColorRef`/`FontRef`, `withThemeRefs` (schema rewrite), `mapRefs` (walk)                                                                                                                                 |
| `template/validate_template.ts`, `resolve.ts`, `default_template.ts` | rules, resolution, built-in template                                                                                                                                                                     |
| `text/measure.ts`                                                    | `TextMeasurer`, default Arial estimator over `internal/text/width.ts` (table `internal/text/arial_widths.ts`, generated by `scripts/gen_arial_widths.ts` from Liberation Sans; shared with render, I118) |
| `text/estimate.ts`, `build.ts`                                       | height estimate (04 "Оценка высоты"); value → paragraphs                                                                                                                                                 |

### apply

- Order: `context` (`ApplyContextSchema` through `parseOptions`: a non-object throws
  `TypeError`; an unknown key, a `measurer` without `width`/`knows` and `assets` against
  `AssetMetaSchema` are `schema/*` with `data.source = "options"`, paths `/<key>`,
  `/assets/<id>/…`) → `validate(deck)` (errors returned with deck paths) → `ops` is an
  array (`op/invalid`, path `""`) → at most `MAX_OPS` = 1000 (`op/too-many-ops`, path
  `""`) → `validateTemplate(context.template)` (template paths) → operations in order →
  `normalize` → `validate`.
- A host `measurer` is wrapped in `checkedMeasurer` (`text/measure.ts`): a width that is
  not a finite number ≥ 0 or a non-boolean `knows` throws `TypeError`; exceptions of the
  measurer propagate (host bugs, not input).
- Each operation is parsed with `OpSchema` when reached; every Zod issue becomes
  `op/invalid` with the path inside the batch (`/3/slots/body`) and the schema code in
  `data.reason` (it wins over a `reason` the schema diagnostic carries, e.g. `"key"`). The first error stops the batch: `{ ok: false }` without a deck; the
  input deck is never mutated (the batch works on `structuredClone`).
- Problems found by the final `validate` (dangling slide links after `removeSlide`, a
  second title added by `addElement`, a duplicate `slot` label) keep their deck paths.
  Its warnings are returned with the deck.
- Every built or patched element goes through `Batch.finish`: id, `normalizeBySchema`
  (computed numbers are rounded, 01 rule 1), `ElementSchema`; problems are `op/invalid`
  at the value path. So no operation can put an element into the deck that the schema
  rejects.
- Ids (01 "Идентификаторы", R4): next number = 1 + max(numbers in the deck before the
  batch, numbers issued in the batch). Ids issued in the batch are not addressable:
  `op/unknown-slide` / `op/unknown-element`.
- `created` has an entry only for operations that created a slide or an element:
  `addSlide` (slide + elements), `replaceSlide` (elements), `addElement`, `setSlot`
  when it recreates a missing element.
- Template use (`Batch.useTemplate`): `op/template-required`; `op/template-mismatch` for
  another name in `deck.template` or another size; the first use writes `deck.template`.
  Used by `addSlide`, `replaceSlide`, and `setSlot` when the slide's layout has the slot.
- Assets: manifest first, then `context.assets` (copied into the manifest); else
  `op/unknown-asset` at the reference path. Applies to slot pictures, canonical elements
  (via `collectReferences`), slide backgrounds, layout backgrounds and decor.

### Slot kinds (`SlotKind`, `slots/contract.ts`)

`kind`, `schema` (template slot, strict object with a `kind` literal), `value` (op value
schema), `updateNeedsTemplate`, `check(slot, { path })` (template rules beyond structure,
`schema/template-invalid`), `create(slot, value, ctx)`, `accepts(element)`,
`update(element, value, slot | undefined, ctx)`. `SlotContext` gives `path`, `theme`,
`report`, `asset`, `fitText`. Values of different kinds must be disjoint: `kindOfValue`
takes the first kind whose `value` schema accepts the value. Adding the table or chart
kind: `slots/<kind>.ts` + one line in `SLOT_KINDS` + the layout in `defaultTemplate`.

- **text**: `shape` `rect`, no fill or stroke, slot frame; `valign`, `inset` from the
  style; each paragraph gets `align`, `lineSpacing`, `spaceAfter`; arrays get `list` (slot
  `list`, default bullet) and `level`; runs get font/size/color from the style, bold and
  italic = style OR markup, links get `linkColor` (default `$link`) and underline. Strings
  are split at `\n` into paragraphs; in list items `\n` stays a line break. Lists deeper
  than level 8 are `op/invalid`. `setSlot` keeps the rectangle, `valign`, `inset`; font,
  color and paragraph properties come from the first run/paragraph; bold/italic are the
  emphasis every run has (see proposed decision in the stage-4 report); with the template
  slot the size is its nominal size with fitting, else the element's size without fitting.
- **image**: `placeInSlot(frame, fit, meta)` → frame, rotation, flipH, crop by the
  orientation table; mask from the slot; `image/alt-missing` without `alt`. `setSlot`
  needs the template slot (else `op/template-required` / `op/unknown-layout` /
  `op/unknown-slot`), recomputes geometry and crop, keeps id, `opacity`, `link`.

### setSlot

Finds the element by its `slot` label. Template slot = template → slide `layout` → slot.
`null` removes the element (`op/required-slot-missing` for a required template slot;
`op/slot-not-found` if there is neither element nor template slot). No element: recreated
from the template slot (inserted before the first element of a later slot of the
layout) or `op/slot-not-found`. Kind mismatch with the template slot or the element:
`op/slot-value-type`.

### Text fitting (`TextFitter.fit`, `batch.text`)

Fill ratio = estimated height / box height (`text/estimate.ts`). Unknown font
(`!measurer.knows`) → `text/unknown-font-metrics` once per font per batch. Ratio ≤ 1:
unchanged. With `fit`: sizes nominal − 1, − 2, … while above `minSize`, then `minSize`;
the first that fits wins → `text/shrunk { from, to }`; none fits → set at `minSize`,
`text/shrunk` and `text/overflow { ratio }`. Without `fit`: `text/overflow`, size kept.
Canonical ops that add or change shape text are estimated without fitting.

### Template

- `validateTemplate`: version gate (`schema/unsupported-version`), Zod (`schema/*` codes,
  limits of R12 as `.max()` → `schema/invalid-value`), then `schema/template-invalid`:
  unknown `$color`, font refs other than `$heading`/`$body`, missing `link` color, duplicate
  layout or slot names, slot outside the slide, two title slots, `fit.minSize > size`.
  Decor elements additionally pass their feature's `check` (canonical codes).
- `DecorElementSchema` is built from `FEATURES` (`omit` `id`, `slot`, `role`) with
  `withThemeRefs`, which clones the schema tree replacing `ColorSchema` by
  `ColorRefSchema` and `FontNameSchema` by `FontRefSchema`. `mapRefs(schema, value, fn)`
  walks a validated value along a schema and maps every reference leaf (used for
  checking and for resolution).
- Template version is `FORMAT_VERSION` (as the deck, I1).

### outline (`src/outline.ts`)

Precondition: the deck passed `validate` (no `Result`, no validation). A value without
`slides` (array) and `assets` (object) throws `TypeError` ("run validate first"); any
other invalid deck gives an unspecified outline or a `TypeError` from the walk.

`{ version: FORMAT_VERSION, size, template?, assets: {id: {type, width, height}} (sorted),
slides: [{ id, layout?, background, slots?, elements?, notes? }] }`. Elements with a
`slot` label and content go to `slots` (content = the projection field named after the
element type, `text` for a shape); the rest go to `elements` via `outlineElement`. Slot
text drops bold/italic that every non-empty span has (the slot style), so a bold title
reads as plain text and `setSlot` with it gives the same runs. `slots` and `assets` are
built from a `Map` / entries, so a slot labelled `__proto__` or `constructor` is an
ordinary key (S-M3).

### Known gaps

- `op/slot-overflow` (04 "Слот таблицы") cannot be triggered in 0.1: there is no table
  slot kind. The 10 criterion "every code is triggered by a test" has this one exception
  until stage 6; the placeholder test `F14: op/slot-overflow …` in `apply.test.ts`
  fails as soon as a table slot appears, so the real test is not forgotten.

### Fixtures and generated files

- `src/semantic/fixtures/showcase.{ops,context,deck}.json` and `<assetId>.png`: the demo
  deck, one slide per layout, generated by `node scripts/gen_showcase.ts`; tests re-apply
  the batch and verify the picture.
- `test/fixtures/spec/04-semantic.example*.json`: the 04 examples as written.
- `schema/ops-<version>.json`, `schema/template-<version>.json` from `pnpm gen:schema`.

## bundle

Entry `lilideck/bundle` (02 "Контейнер .lilideck"). Imports root and `internal/zip`.

```ts
function packBundle(
  deck: Deck,
  store: AssetStore,
  options?: PackBundleOptions,
): Promise<Result<Uint8Array>>;
interface PackBundleOptions {
  assetLimits?: Partial<AssetLimits>; // the store's gate limits; default DEFAULT_ASSET_LIMITS
}
function unpackBundle(
  bytes: Uint8Array,
  options?: UnpackBundleOptions,
): Promise<Result<{ deck: Deck; store: AssetStore }>>;
interface UnpackBundleOptions {
  store?: AssetStore; // default: createMemoryAssetStore()
  limits?: Partial<BundleLimits>;
  signal?: AbortSignal; // -> import/aborted
}
type BundleLimits = ZipLimits & JsonLimits; // maxJsonBytes 50 MiB -> limit/json-size, maxJsonDepth 64 -> limit/json-depth
```

Options of both functions follow the global convention (`parseOptions`, strict, `store`
and `signal` checked by shape; not an object: `TypeError`). `limits` is parsed with
`parseLimits(DEFAULT_IMPORT_LIMITS, …)` from the root: any name of
`ImportLimits` is accepted (02-assets), validated, and the ones that do not apply to a
container are ignored; an invalid value or unknown name is a `schema/*` error with
`data.source = "options"`.

### packBundle

- `assetLimits` through `parseLimits(DEFAULT_ASSET_LIMITS, …, ["assetLimits"])`: invalid is
  `schema/*` with `data.source = "options"`, nothing else is done.
- `validate` first; errors: no archive, the validate diagnostics are returned. Warnings
  are carried into the result.
- `deck.json` is `JSON.stringify(normalize(deck))`, UTF-8 without BOM, deflate level 6.
  Assets of the normalized manifest only (orphans are not written), stored, named
  `assets/<id>.<ext>`, ordered by `orderEntries(entries, ["deck.json"])`. Byte-reproducible.
- Every asset: missing in the store → `asset/missing` (path `/assets/<id>`); otherwise
  `verifyAssetBytes` with `assetLimits` (02: "везде, где байты доступны"). Any error: no
  archive.

### unpackBundle

Order; every step stops on error and there is no partial result:

1. `openZip` with the zip limits: `limit/*` and `import/*` codes of the shared zip layer
   unchanged (`../x` is `import/unsafe-part-name`).
2. Entry names, exact and case-sensitive: `deck.json` and
   `assets/<32 lower-case hex>.<png|jpg|gif>`, each id once. Anything else, and a missing
   `deck.json`: `bundle/invalid-structure` with `data.entry` (all such entries reported).
3. `deck.json` is read with `cap: maxJsonBytes → limit/json-size`; then a linear byte scan
   counts `[`/`{` outside strings: over `maxJsonDepth` is `limit/json-depth` before
   `JSON.parse`. Invalid UTF-8, a BOM or invalid JSON: `bundle/invalid-structure`
   (`data.entry: "deck.json"`). Then `validate`.
4. Manifest against entries: a manifest id without an entry (path `/assets/<id>`) and an
   asset entry not in the manifest: `bundle/invalid-structure`.
5. Each asset: zip read errors stop at once; extension ≠ signature (or no signature):
   `bundle/invalid-structure` (path `/assets/<id>`); `store.put` (the store's gate; gate
   diagnostics get path `/assets/<id>`); `compareAssetRef` against the manifest key, which
   equals the entry name → `asset/mismatch`.
6. Result: `normalize(deck)` and the store.

- Rejects with `TypeError` only if `bytes` is not a `Uint8Array` or `options` is not an
  object (caller bugs). Like `importPptx`, an
  exception from a defect or a throwing host store is `import/internal-error`
  (`data.error`), and `signal` is checked before the archive is opened, during the read of
  `deck.json` (passed to the zip reader), after a macrotask yield before `JSON.parse`,
  before `validate`, after `readDeck`, before each asset and before `normalize`: aborted is
  `import/aborted` (CR14, N3).
- Store side effects: assets are put one by one after steps 1–4; on a later failure or
  abort the assets already put stay in a host `store` (no rollback). The default store is
  simply not returned.
