# lilydeck

A light JSON model of presentations for AI agents. An agent describes content and intent ("a slide
with a title and three points"); lilydeck takes care of coordinates, styles and OOXML. The JSON
document is the source of truth, and a pptx file is an export artifact, like a PDF.

- **Operations** create and change a deck through layouts and slots of a template, or element by
  element.
- **Export** writes pptx with its own OOXML writer. Same input, same bytes.
- **Import** reads pptx behind a defensive layer, keeps what the schema describes and reports what
  it dropped or simplified.
- **Render** turns a slide into an HTML string for previews.
- **Outline** is a compact view of a deck for the agent's context.

Every function that consumes input returns a result with diagnostics instead of throwing. Each
diagnostic has a stable code and a JSON Pointer, so an agent can fix its own mistakes.

The library is isomorphic: Node 22 or newer, the latest Chrome, Firefox and Safari, and Web Workers.
It does not touch the network or the file system. Runtime dependencies: `zod`, `fflate`, `sax`.

> **Alpha.** This is 0.1, the first public release. The format and the API will change before 1.0;
> a 0.n package reads only decks of format version `"0.n"`. See [Known limits](#known-limits).

For an MCP server over this library, see [`lilydeck-mcp`](https://www.npmjs.com/package/lilydeck-mcp).

## Install

```sh
npm install lilydeck
```

## Quick start

```ts
import { writeFile } from "node:fs/promises";
import { createDeck, createMemoryAssetStore } from "lilydeck";
import { apply, defaultTemplate } from "lilydeck/semantic";
import { exportPptx } from "lilydeck/export";

const result = apply(
  createDeck(),
  [
    { op: "addSlide", layout: "title", slots: { title: "Quarterly review", subtitle: "Q3 2026" } },
    {
      op: "addSlide",
      layout: "title-content",
      slots: {
        title: "Highlights",
        body: [
          "Revenue grew by **18%**",
          { text: "Churn went down", children: ["2 pp below last quarter"] },
        ],
      },
      notes: "Start with revenue.",
    },
  ],
  { template: defaultTemplate },
);
if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));

const pptx = await exportPptx(result.value.deck, createMemoryAssetStore());
if (pptx.ok) await writeFile("deck.pptx", pptx.value);
```

`result.value.deck` is a plain JSON document: store it, send it, diff it. `result.value.created`
lists the slide and element ids each operation created.

## Entry points

| Import              | What it gives                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `lilydeck`          | types and Zod schemas, `validate`, `normalize`, `createDeck`, `outline`, `texts`, asset store and gate, diagnostics |
| `lilydeck/semantic` | `apply` and the operation schemas, `defaultTemplate`, `validateTemplate`, the text measurer                         |
| `lilydeck/export`   | `exportPptx(deck, store, options?)`                                                                                 |
| `lilydeck/import`   | `importPptx(bytes, options?)`, `DEFAULT_IMPORT_LIMITS`                                                              |
| `lilydeck/render`   | `renderSlide(deck, slideId, options?)`                                                                              |
| `lilydeck/schema/*` | JSON Schema of the deck, the operations and the template: `deck-0.1.json`, `ops-0.1.json`, `template-0.1.json`      |

Entry points are independent: a browser preview that only renders does not load the importer.

## Results and diagnostics

```ts
type Result<T> =
  { ok: true; value: T; diagnostics: Diagnostic[] } | { ok: false; diagnostics: Diagnostic[] };

interface Diagnostic {
  code: DiagnosticCode; // stable, "<group>/<name>", e.g. "schema/missing-field"
  severity: "error" | "warning" | "info";
  path?: string; // JSON Pointer into the input
  message: string; // short English explanation, not part of the contract
  data?: Record<string, unknown>;
}
```

`ok` is `false` exactly when there is at least one `error`. Warnings, such as text that will not
fit its box (`text/overflow`), come with a successful result. All codes are in `DIAGNOSTIC_CODES`.

## Operations

`apply(deck, ops, context?)` runs a batch of operations atomically: either all of them apply or the
deck stays as it was. Operations:

- semantic, through the template: `addSlide`, `replaceSlide`, `setSlot`;
- slide-level: `updateSlide`, `moveSlide`, `removeSlide`;
- element-level: `addElement`, `updateElement`, `removeElement`.

The built-in template has seven layouts: `title`, `section`, `title-content`, `two-columns`,
`image-text`, `quote`, `blank`. Text slots accept a small inline Markdown subset (`**bold**`,
`*italic*`, `[links](https://…)`) and nested lists. Templates are data; check your own with
`validateTemplate`.

`updateElement.set` accepts JSON Pointer keys to change one place inside an element without
resending it:

```ts
{ op: "updateElement", element: "e5", set: { "/text/paragraphs/0/runs/0/color": "#C00000" } }
```

## Pictures

Picture bytes live outside the JSON, in an `AssetStore`. `store.put` passes them through the asset
gate (format sniffing, size and pixel limits, metadata stripping) and returns an id:

```ts
import { createDeck, createMemoryAssetStore } from "lilydeck";
import { apply, defaultTemplate } from "lilydeck/semantic";

const store = createMemoryAssetStore();
const photo = await store.put(pngBytes);
if (!photo.ok) throw new Error(JSON.stringify(photo.diagnostics));

const result = apply(
  createDeck(),
  [
    {
      op: "addSlide",
      layout: "image-text",
      slots: {
        title: "Our office",
        image: { asset: photo.value.id, alt: "The front door" },
        body: "Open since 2024",
      },
    },
  ],
  { template: defaultTemplate, assets: { [photo.value.id]: photo.value.meta } },
);
```

PNG, JPEG and GIF are stored as is. Pass an `ImageProcessor` to `createMemoryAssetStore` to convert
other formats. A host with its own storage implements the `AssetStore` interface and uses
`admitAsset` for the gate.

## Import

```ts
import { importPptx } from "lilydeck/import";

const imported = await importPptx(bytes, { limits: { maxSlides: 200 } });
if (imported.ok) {
  const { deck, store } = imported.value;
  // imported.diagnostics lists what was dropped or simplified
}
```

Import is "best effort": what the schema does not describe is dropped or simplified, and every loss
is a diagnostic. `.ppt` and password-protected files are rejected (`import/encrypted`).

## Render and outline

```ts
import { outline } from "lilydeck";
import { renderSlide } from "lilydeck/render";

const html = renderSlide(deck, deck.slides[0].id, { assetUrl: (id) => urls.get(id) });
const view = outline(deck); // slides, slots and text in a compact form for an agent
```

`renderSlide` builds markup only from allow-listed tags, attributes and CSS; nothing from the deck
becomes markup. Pictures appear only for URLs `assetUrl` returns; without it they are placeholders.
The render is for previews and does not match PowerPoint pixel for pixel.

## Content Security Policy

Zod compiles validators with `new Function` unless told otherwise. Under a CSP without
`'unsafe-eval'`, turn that off before lilydeck loads:

```ts
import { z } from "zod";
z.config({ jitless: true });
```

## Known limits

0.1 is an alpha. Before relying on it, know that:

- **Import is not hardened for hostile files yet.** Byte limits on the archive do not bound memory:
  a small crafted pptx (one or two MiB) can make the parser use gigabytes of heap. Import only files
  you trust, or run it in a worker or a process with a memory limit.
- Shapes are rectangles only; strokes have no dash styles. Other geometries become rectangles on
  import (with text) or are dropped (without text).
- Fills and strokes are solid: no gradients, shadows or effects. No groups (flattened on import),
  video, audio, SmartArt, animations, slide numbers, footers or embedded fonts.
- Tables and charts are supported in the schema, import, export, render and outline, but the
  built-in template has no table or chart slots yet: add them with `addElement`.
- Text overflow is estimated with Arial metrics; pass your own `measurer` to `apply` for other
  fonts.
- The output has not yet been checked by hand in every PowerPoint version: report a file that
  PowerPoint asks to repair.
- A picture with an extreme aspect ratio (for example 30000×1) in a `cover` slot can produce a crop
  that `apply` then rejects with `schema/invalid-value`.

## License

[MIT](./LICENSE)
