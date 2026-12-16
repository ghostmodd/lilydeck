---
name: lilydeck-create-deck
description: Builds a presentation from scratch with the lilydeck MCP server (tools template_describe, deck_create, deck_apply, asset_add, slide_list, deck_export). Use when the user asks for a presentation, a deck, slides or a pptx and lilydeck tools are available; read it before the first lilydeck call. Covers planning the story, choosing layouts, writing slot text that fits, pictures, speaker notes, reading diagnostics and exporting.
---

# Building a deck with lilydeck

The deck lives on the server. You send operations; the template places and styles the content of
layout slots, so you never set coordinates or fonts for slot text. Every write returns diagnostics:
they are the only feedback about the result, because you cannot see the slides.

The examples use the built-in template `default`. A host can install its own: take layout names,
slot names and capacities from `template_describe`, not from this file.

## Workflow

1. `template_describe`, once. Read each layout's `description` (when to use it) and each slot's
   `description` (how much fits) and `required`.
2. Plan the whole deck before the first write: one line per slide with its message, layout and
   content (see "Plan the story").
3. `deck_create` with a `title` (it becomes the file name) and every slide that has no picture, as
   one `ops` batch. Not one call per slide.
4. Read `created` (the new ids) and `diagnostics`; fix what they report (see "Read the result").
5. Second batch, one `deck_apply`: everything that needs the deck or an id from the first
   batch. Picture slides (after `asset_add`), and charts, tables and cards on the slides you
   prepared for them. Read the skill `lilydeck-charts-tables` before the first chart or table and
   `lilydeck-backgrounds-decor` before the first card.
6. Third batch, backgrounds and decoration (`lilydeck-backgrounds-decor`): the colors and style
   the user asked for. If the user said nothing about the look and the template is the built-in
   `default`, apply that skill's default look in full: this step is part of building the deck,
   not an extra. Skip it only if the user asked for a plain deck, or the host has its own
   template, which then owns the look.
7. `slide_list`, once, to check the whole deck (see "Finish").
8. `deck_export`, then tell the user where the file is.

If the request leaves the audience, the goal or the facts open, ask before building. Otherwise
build, and say in the final reply what you assumed.

When the user gives a topic and no material, build from what is established general knowledge
about it. Keep out everything specific that you would have to make up: figures, benchmarks,
dates, names, and claims about the user's own team, product or customers. Say on the slide or in
`notes` what is to be measured or confirmed, and list it in the final reply.

## Plan the story

- Decide the one thing the audience should remember or approve. Say it on the slide right after
  the title slide and end the deck with what happens next.
- One message per slide. The title states the message as a short sentence, within the title slot's
  capacity. Read the titles in order: they alone must tell the story.
- Use only facts the user gave or that you can source. Never invent numbers, quotes, names or
  dates, and never chart illustrative data. Arithmetic on the user's numbers is fine; check it. If
  a slide needs a fact you do not have, leave the slide out and tell the user what is missing.
- Text on a slide is what the audience reads in ten seconds. Detail, caveats and transitions go to
  `notes`.
- Write the slides in the language of the user's request, numbers included: a Russian deck says
  "4,2 млн $" and "3,1%", with a decimal comma.
- These are defaults. An outline, a slide count, titles or wording that the user gives win over
  them.

| Topic title (weak) | Message title (use)                       |
| ------------------ | ----------------------------------------- |
| Pilot results      | Scanning cut picking errors by two thirds |
| Error rate by week | Errors fell in every week of the pilot    |
| Rollout plan       | All four sites live by June               |
| Next steps         | Decision needed today                     |

### Example: from a request to a plan

Request: "Deck for the ops review. The barcode pilot in Riga worked and we want money to roll it
out. Picking errors went from 3.1% to 1.0% of order lines, 41,000 lines over 8 weeks; weekly: 3.1,
2.6, 2.0, 1.6, 1.3, 1.1, 1.0, 1.0. Pickers were back to paper speed by week 3, training took one
shift each. We need 40 scanners, $52,000 one-off, the other three sites live by June. Marta Ozola,
shift lead, said: 'I stopped double-checking every pallet. If it does not beep, it is right.'
Photo of the station: dock-3.png."

| #   | Title: the message                        | Layout                    | Content                                    |
| --- | ----------------------------------------- | ------------------------- | ------------------------------------------ |
| 1   | Barcode scanning: pilot results           | `title`                   | who and when in the subtitle               |
| 2   | Scanning cut picking errors by two thirds | `title-content`           | three findings with evidence, then the ask |
| 3   | Errors fell in every week of the pilot    | `two-columns`, title only | line chart of the weekly rate              |
| 4   | What changed for a picker                 | `two-columns`             | paper list against scanner                 |
| 5   | (the quotation)                           | `quote`                   | Marta's words                              |
| 6   | The scanner station at dock 3             | `image-text`              | the photo and three facts about it         |
| 7   | All four sites live by June               | `title-content`           | steps by month                             |
| 8   | Decision needed today                     | `title-content`           | the three approvals                        |

## Pick the layout by the shape of the content

| Content                                                    | Layout in `default`                                     |
| ---------------------------------------------------------- | ------------------------------------------------------- |
| Opening                                                    | `title`                                                 |
| Start of a new part, in a deck of more than about 8 slides | `section`                                               |
| 3–5 parallel points, or one short paragraph                | `title-content`                                         |
| Two things side by side: before/after, pros/cons, A or B   | `two-columns`                                           |
| One picture with its explanation                           | `image-text`                                            |
| One statement that stands alone: a takeaway, a quotation   | `quote`                                                 |
| Numbers over time or across categories                     | title-only slide + chart (`lilydeck-charts-tables`)     |
| Items compared by several attributes                       | title-only slide + table (`lilydeck-charts-tables`)     |
| One to four key numbers, or a few steps                    | title-only slide + cards (`lilydeck-backgrounds-decor`) |

A title-only slide is a layout whose only required slot is the title: in `default` that is
`two-columns` with both columns left empty. The `op/slot-unfilled` info diagnostics it returns are
expected.

Vary the shape with the content. If three slides in a row are bullet lists, check whether one of
them is really a comparison, a number series or a quotation. The same goes for cards: they are
for a few standalone numbers or steps, not for every slide. Parts of one whole (60%, 30%, 10%)
are a pie, and a list of things with a line about each is a list or two columns.

## Write slot values

- A text value is a string (paragraphs separated by `\n`) or an array (a list). An array item is a
  string or `{"text", "children"}` for sub-points. One slot holds either paragraphs or a list.
- Inline Markdown is `**bold**`, `*italic*` and `[text](https://…)`. Nothing else: `#`, `-`, `•`,
  backticks, HTML and emoji shortcodes stay on the slide as typed.
- The list marker belongs to the slot. Do not type bullets, dashes or numbers into list items. For
  steps, start each item with its date or stage; if the numbers matter, pass one string of
  numbered lines (`"1. …\n2. …"`).
- Stay within the capacity in the slot's `description` ("up to 8 items of 70 characters"). A
  sub-point counts as an item.
- Fill the slide: 3–5 items that are full thoughts, each with its fact. Three two-word bullets
  leave the slide empty; add the evidence as a sub-point instead of a new slide.
- A sub-point adds a fact: a number, a source, a consequence. With nothing to add, leave the item
  without one. Padding that restates the item ("Hire five salespeople" / "A stronger sales team")
  is worse than white space.
- Do not repeat on a slide what its chart or table already shows. Beside a chart, write what the
  numbers mean.
- A fact gets one form in the deck. Do not show the same numbers as a list on one slide and as
  cards or a chart on the next: keep the stronger form and use the freed slide for what the
  numbers mean, or drop it. The summary slide after the title is the exception: it states the
  conclusions that the later slides prove.
- `notes` is plain text, no Markdown.
- `deck_outline` shows slot text back as Markdown and escapes its special characters:
  `(3.8M)` reads `\\(3.8M\\)` in the JSON. The backslashes are not on the slide, and such a
  value can be sent back as it is. A `title` in a write result or in `slide_list` is plain text
  for reading, not a slot value.

### Example: the first batch

Of the result, `created` and `diagnostics` are shown in full. The real result also carries
`slides`, the outline of the new slides, which is left out here.

```json deck_create
{
  "title": "Barcode scanning pilot",
  "ops": [
    {"op": "addSlide", "layout": "title", "slots": {"title": "Barcode scanning: pilot results", "subtitle": "Warehouse operations review · Riga site, weeks 1–8"}},
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "Scanning cut picking errors by two thirds", "body": [
      {"text": "Picking errors fell from **3.1%** to **1.0%** of order lines", "children": ["Measured on 41,000 lines over eight weeks"]},
      {"text": "Pickers were back to paper speed by week three", "children": ["Training took one shift per person"]},
      {"text": "We ask to equip the other three sites by June", "children": ["40 scanners, a one-off cost of $52,000"]}
    ]}, "notes": "Lead with the error rate: it is what customers feel. The weekly numbers are on the next slide."},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "Errors fell in every week of the pilot"}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "What changed for a picker",
      "left": "**Paper list**\nWalks the aisle with a printed list and ticks lines by hand.\nA wrong item is found at packing, or by the customer.",
      "right": "**Scanner**\nScans the shelf, then the item.\nA wrong item beeps at once, and stock updates as they go."}},
    {"op": "addSlide", "layout": "quote", "slots": {"quote": "I stopped double-checking every pallet. If it does not beep, it is right.", "author": "Marta Ozola, shift lead, Riga"}},
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "All four sites live by June", "body": [
      "**March:** order 40 scanners, extend Wi-Fi in Tallinn",
      "**April:** shift leads train their pickers, one shift each",
      "**May:** Tallinn and Vilnius go live",
      "**June:** Kaunas goes live, paper lists are retired"
    ]}},
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "Decision needed today", "body": [
      "Approve **$52,000** for 40 scanners and licences",
      "Name a rollout owner at each site",
      "Agree to retire paper lists by 30 June"
    ]}, "notes": "The budget is one-off. If asked about running cost: licences are included for the first year."}
  ]
}
```

```json result
{
  "deckId": "d_k2Hq8ZrT5mXw9LpA",
  "revision": 1,
  "slideCount": 7,
  "created": [
    {"op": 0, "slide": "s1", "elements": ["e1", "e2", "e3"]},
    {"op": 1, "slide": "s2", "elements": ["e4", "e5"]},
    {"op": 2, "slide": "s3", "elements": ["e6"]},
    {"op": 3, "slide": "s4", "elements": ["e7", "e8", "e9"]},
    {"op": 4, "slide": "s5", "elements": ["e10", "e11"]},
    {"op": 5, "slide": "s6", "elements": ["e12", "e13"]},
    {"op": 6, "slide": "s7", "elements": ["e14", "e15"]}
  ],
  "diagnostics": [
    {"code": "op/slot-unfilled", "severity": "info", "path": "/2/slots/left"},
    {"code": "op/slot-unfilled", "severity": "info", "path": "/2/slots/right"}
  ]
}
```

What to notice:

- Slide 2 carries the whole argument: a reader who stops there knows the result and the ask.
- `s3` is the title-only slide for the chart. Its two `op/slot-unfilled` diagnostics are the empty
  columns, left empty on purpose.
- In `two-columns` the bold first paragraph names the column; the rest are plain paragraphs.
- The picture slide is missing: a picture needs the deck to exist first.

## Pictures

1. `asset_add` puts the picture into the deck and returns its id and pixel size. `file` is a
   reference in the host's workspace; without a workspace the tool takes `base64`. The server does
   not download URLs: ask the user to put the file where the server reads it.
2. Use the id in an image slot as `{"asset", "alt"}`, or in an image element.

You cannot see the picture. Write `alt` from what the user said it shows; do not describe details
you were not told. A picture slot without `alt` returns the warning `image/alt-missing`.

A picture slot crops the picture to fill its frame, which suits photos. A screenshot or diagram
that must stay whole goes in as an element whose `w / h` equals the picture's `width / height`,
inside the content area of a title-only slide; other proportions return `image/distorted`.

### Example: the second batch

```json asset_add
{"deckId": "d_k2Hq8ZrT5mXw9LpA", "file": "dock-3.png"}
```

```json result
{"asset": {"id": "74e2149a79006d0d9ebc95976dc251ea", "type": "image/png", "width": 1200, "height": 800}}
```

The picture slide goes to its place with `at` (0-based), and the chart goes onto `s3` from
`created`, in the same batch:

```json deck_apply
{
  "deckId": "d_k2Hq8ZrT5mXw9LpA",
  "ops": [
    {"op": "addSlide", "layout": "image-text", "at": 5, "slots": {"title": "The scanner station at dock 3",
      "image": {"asset": "74e2149a79006d0d9ebc95976dc251ea", "alt": "A handheld barcode scanner in its charging cradle next to a packing table"},
      "body": ["One cradle serves a team of four", "Scanners charge between shifts", "A spare unit stays at every dock"]}},
    {"op": "addElement", "slide": "s3", "element": {"type": "chart", "x": 48, "y": 124, "w": 864, "h": 368,
      "chart": "line", "categories": ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8"],
      "series": [{"name": "Picking errors", "values": [0.031, 0.026, 0.02, 0.016, 0.013, 0.011, 0.01, 0.01]}],
      "dataLabels": true, "valueFormat": "0.0%", "valueAxisTitle": "Share of order lines",
      "textStyle": {"font": "Arial", "size": 14, "color": "#52606D"}, "colors": ["#2563EB"]}}
  ]
}
```

```json result
{
  "revision": 2,
  "slideCount": 8,
  "created": [
    {"op": 0, "slide": "s8", "elements": ["e16", "e17", "e18"]},
    {"op": 1, "elements": ["e19"]}
  ],
  "diagnostics": []
}
```

The new slide is `s8` but stands sixth: ids name slides, they are not positions.

## Read the result of every write

A rejected batch is the error `mcp/operation-failed`: nothing was applied. Fix the operation and
send the whole batch again.

An applied batch is never sent again. `deck_apply` is not idempotent: a repeated `addSlide` or
`addElement` adds a second copy, and nothing warns about it. If you are not sure whether a call
went through, call `slide_list` and compare `revision` before sending anything.

A result does not repeat the text you sent. For every added or changed slide it gives one short
record: `id`, `index` (the position, from 0), `layout`, `title`, `elements` (how many of each
type) and `notes: true` when there are notes.

- A path that starts with a number points into your batch: `/1/slots/content` is `slots.content`
  of the second operation.
- A path that starts with `/slides/` points into the deck as it would be after the batch (slide
  and element indexes, 0-based): the operations were well formed, but the result breaks a rule.

An applied batch can still carry diagnostics:

| Code                | Severity | Meaning and what to do                                                                                                                                                                 |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text/overflow`     | warning  | The text does not fit even at the smallest size and spills out of its box. Always fix: cut the text or split the slide.                                                                |
| `text/shrunk`       | info     | The font was reduced to fit (`data.from`, `data.to`). In a title: shorten it, or titles differ in size from slide to slide. In a body: more than 2 points smaller means too much text. |
| `op/slot-unfilled`  | info     | An optional slot is empty. Expected when you left it empty on purpose.                                                                                                                 |
| `image/alt-missing` | warning  | Add `alt`: `setSlot` for a picture slot, `updateElement` with `{"alt": …}` for an image element.                                                                                       |
| `image/distorted`   | warning  | The frame of an image element has other proportions than the picture. Fix `w` or `h`.                                                                                                  |

Warnings about the deck (paths from `/slides/`) come back with every later write until fixed.

### Example: a rejected batch

```json deck_apply fails=op/unknown-slot
{
  "deckId": "d_k2Hq8ZrT5mXw9LpA",
  "ops": [
    {"op": "setSlot", "slide": "s1", "slot": "subtitle", "value": "Warehouse operations review · March 2027"},
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "Risks we watched for", "content": ["Wi-Fi gaps in the cold store"]}}
  ]
}
```

```json result
{
  "error": {
    "code": "mcp/operation-failed",
    "diagnostics": [
      {"code": "op/unknown-slot", "severity": "error", "path": "/1/slots/content", "data": {"slot": "content", "slots": ["title", "body"]}}
    ]
  }
}
```

Operation 1 named a slot the layout does not have; `data.slots` lists the real ones. The first
operation was not applied either. Send both again with `body`.

### Example: too much text

```json deck_apply reports=text/shrunk
{
  "deckId": "d_k2Hq8ZrT5mXw9LpA",
  "ops": [
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "What the pilot taught us", "body": [
      {"text": "Label every shelf before the scanners arrive, not after", "children": ["Two days were lost in week one to relabelling aisle C"]},
      {"text": "Check Wi-Fi coverage in the cold store before go-live", "children": ["Scanners dropped offline behind the freezer doors until a repeater was added"]},
      {"text": "Let shift leads train their own teams", "children": ["One shift per person was enough, and questions went to someone they know"]},
      {"text": "Start with one aisle and one shift, then widen", "children": ["The night shift joined in week two without a single lost order"]},
      {"text": "Keep paper lists as a fallback for the first two weeks", "children": ["They were used eleven times, all in the first six days"]},
      {"text": "Put a spare scanner at every dock", "children": ["Three units failed in eight weeks, and each swap took under a minute"]}
    ]}}
  ]
}
```

```json result
{
  "created": [{"op": 0, "slide": "s9", "elements": ["e20", "e21"]}],
  "diagnostics": [
    {"code": "text/shrunk", "severity": "info", "path": "/0/slots/body", "data": {"from": 20, "to": 17}}
  ]
}
```

Twelve lines in a slot for eight: the body dropped three points below the other slides. The slide
was created, so fix it in place. These are two messages, so it becomes two slides: `setSlot`
rewrites the first, `addSlide` adds the second.

```json deck_apply
{
  "deckId": "d_k2Hq8ZrT5mXw9LpA",
  "ops": [
    {"op": "setSlot", "slide": "s9", "slot": "title", "value": "Prepare the site before go-live"},
    {"op": "setSlot", "slide": "s9", "slot": "body", "value": [
      {"text": "Label every shelf before the scanners arrive", "children": ["Two days were lost in week one to relabelling aisle C"]},
      {"text": "Check Wi-Fi coverage in the cold store", "children": ["Scanners dropped offline behind the freezer doors"]},
      {"text": "Let shift leads train their own teams", "children": ["One shift per person was enough"]}
    ]},
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "Stay close for the first two weeks", "body": [
      {"text": "Start with one aisle and one shift, then widen", "children": ["The night shift joined in week two without a lost order"]},
      {"text": "Keep paper lists as a fallback", "children": ["They were used eleven times, all in the first six days"]},
      {"text": "Put a spare scanner at every dock", "children": ["Three units failed in eight weeks; a swap took a minute"]}
    ]}}
  ]
}
```

## Finish

Look at the whole deck once with `slide_list` and check:

- the titles, read in order, tell the story, and the last slide says what happens next;
- every chart, table and picture is on the slide it was meant for (`elements` counts them);
- no warning is left unfixed.

```json slide_list
{"deckId": "d_k2Hq8ZrT5mXw9LpA"}
```

```json result
{
  "slideCount": 10,
  "slides": [
    {"id": "s1", "index": 0, "layout": "title", "title": "Barcode scanning: pilot results"},
    {"id": "s2", "index": 1, "title": "Scanning cut picking errors by two thirds", "notes": true},
    {"id": "s3", "index": 2, "title": "Errors fell in every week of the pilot", "elements": {"shape": 1, "chart": 1}},
    {"id": "s4", "index": 3, "title": "What changed for a picker"},
    {"id": "s5", "index": 4, "layout": "quote", "title": "I stopped double-checking every pallet. If it does not beep, it is right."},
    {"id": "s8", "index": 5, "title": "The scanner station at dock 3", "elements": {"shape": 2, "image": 1}},
    {"id": "s6", "index": 6, "title": "All four sites live by June"},
    {"id": "s7", "index": 7, "title": "Decision needed today", "notes": true},
    {"id": "s9", "index": 8, "title": "Prepare the site before go-live"},
    {"id": "s10", "index": 9, "title": "Stay close for the first two weeks"}
  ]
}
```

A slide without a title (the quote) shows its first text. Do not read the deck back with
`deck_outline`: you wrote its text in this conversation.

Then export. `name` defaults to the deck title, with characters a file name cannot hold
replaced; after later changes export again with `"overwrite": true`.

```json deck_export
{"deckId": "d_k2Hq8ZrT5mXw9LpA", "name": "barcode-pilot"}
```

```json result
{"name": "barcode-pilot.pptx", "delivery": "workspace", "file": "barcode-pilot.pptx"}
```

In the final reply give the file name and where it is (`delivery` is `workspace`: the host's
folder, see `uri`; `inline`: attached to the result), the number of slides, what you assumed and
what the user should check or supply. Do not narrate the tool calls.

## Keep the calls few

- `schema_get` returns tens of kilobytes. The description of `deck_apply` and these skills cover
  normal work.
- `slide_render` returns HTML for a host that displays it. It does not show you the slide; overflow
  is reported by diagnostics.
- `slide_get` is for the geometry and style of elements. For text and data `deck_outline` is
  enough.
- `deck_outline` without `slideIds` returns the text of every slide. After building a deck you
  do not need it: `slide_list` is the check. To see one slide again, name it in `slideIds`.

## Not in this skill

- Charts, tables and other free elements: `lilydeck-charts-tables`.
- Changing a deck that exists, or an imported pptx: `lilydeck-edit-deck`.
- Backgrounds, decoration and cards: `lilydeck-backgrounds-decor`.
- Free positioning of slot text and other fonts: stay with the template's layouts.
