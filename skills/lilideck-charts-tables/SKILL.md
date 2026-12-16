---
name: lilideck-charts-tables
description: Adds charts and tables to a lilideck deck with addElement in deck_apply, and changes their data with updateElement. Use before the first chart or table in a lilideck deck, when the user gives numbers, a comparison by several attributes, or asks for a graph, diagram of data or table. Covers which chart fits the message, where the element goes on the slide, frames, theme colors, number formats, table grid arithmetic and the errors these elements return.
---

# Charts and tables in lilideck

Charts and tables have no layout slot yet. You add them as elements, so three things the template
does for slot text are yours: the slide to put them on, the frame, and the colors and fonts.
Elements take literal values only: `#RRGGBB` in upper case and a font name, never `$accent1`.

The server does not check placement. Nothing warns when a chart covers the title or hangs off the
slide, so take every frame from `template_describe`.

## Where the element goes

1. **The slide.** Create it in the first batch with a layout that gives a title and leaves the
   content area free: one whose only required slot is the title. In `default` that is
   `two-columns`. Leave both columns empty for a full-width element, or fill one column with what
   the numbers mean and put the element in the frame of the other.
2. **The id.** An operation cannot address a slide created in the same batch. Take the slide id
   from `created` and add the elements in the next batch, all of them in one call.
3. **The frame.** Use the `frame` of the slot you left empty. In `default`:

| Placement                           | x   | y   | w   | h   |
| ----------------------------------- | --- | --- | --- | --- |
| Whole content area                  | 48  | 124 | 864 | 368 |
| Left half (the `left` frame)        | 48  | 124 | 420 | 368 |
| Right half (the `right` frame)      | 492 | 124 | 420 | 368 |
| Whole area with a source line under | 48  | 124 | 864 | 336 |
| The source line itself              | 48  | 464 | 864 | 28  |

4. **The style.** From `theme` of `template_describe`: text in `fonts.body`, color `muted` for
   chart labels and `text` for table cells; series colors `accent1`, `accent2`, … in order. Chart
   `textStyle.size` 14 in a whole-area frame and 12 in a half. If the user asked for other
   colors, the examples' blue is not theirs: take the series colors and the table header from
   their palette (the roles and the rule for text on a color are in
   `lilideck-backgrounds-decor`).

## Which chart

| The message                               | Element                                                               |
| ----------------------------------------- | --------------------------------------------------------------------- |
| A few categories or periods compared      | `bar`                                                                 |
| Change over time, five points or more     | `line`                                                                |
| A ranking, or long category names         | `bar` with `"direction": "horizontal"`                                |
| Parts of a whole, two to five parts       | `pie`                                                                 |
| Parts of a whole over time                | `bar` with `"grouping": "stacked"`                                    |
| Two measures in different units           | `bar` plus a series with `"kind": "line", "axis": "secondary"`        |
| Items by several attributes, exact values | table                                                                 |
| One to four numbers                       | no chart: the title and text, or cards (`lilideck-backgrounds-decor`) |

Rules that make a chart read correctly:

- The slide title states the message. Do not repeat it as the chart's `title`; put the unit in
  `valueAxisTitle`. A pie has no axes: show shares with a percent format, or name the unit in
  the slide title, and keep category names short.
- Give percentages as fractions with a percent format: `0.4` with `"valueFormat": "0%"` shows
  40%. A value of `40` with `"0%"` shows 4000%, and without a format shows a bare 40.
- A missing value is `null` (a gap), not `0`.
- Values in a chart are JSON numbers with a point (`3.4`). PowerPoint shows them with the
  separators of the viewer's system, so there is nothing to set. Text is different: in titles,
  lists, cards and table cells write numbers the way the deck's language does ("3,4" in Russian).
- `legend` only when there are two or more series, or for a pie. With one series the title and
  axis already name it.
- `dataLabels: true` while the chart has up to about twelve labels; beyond that they collide.
- `colors`: one per series; for a pie one per category. Keep one color for one thing across the
  deck. For "this period against the last", give the reference series a neutral gray (the
  theme's `line`) and the current one the accent.
- Horizontal bars draw the first category at the bottom: list categories from smallest to largest
  to get the largest on top.
- Chart only numbers the user gave or you can source.

## Examples

The deck for the examples: five title-only slides, one of them with a text column.

```json deck_create
{
  "title": "Acquisition report H1",
  "ops": [
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "Every month beat last year"}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "Search brings 40% of all signups", "left": [
      "Paid and organic search together outweigh the next two channels",
      "Referrals are a quarter of signups with no media spend",
      "Social is the smallest channel and the least tested"
    ]}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "Referrals convert best, ads worst"}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "Spend grew, cost per signup held"}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "Search is the channel to scale"}}
  ]
}
```

```json result
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "created": [
    {"op": 0, "slide": "s1", "elements": ["e1"]},
    {"op": 1, "slide": "s2", "elements": ["e2", "e3"]},
    {"op": 2, "slide": "s3", "elements": ["e4"]},
    {"op": 3, "slide": "s4", "elements": ["e5"]},
    {"op": 4, "slide": "s5", "elements": ["e6"]}
  ]
}
```

### Bars for a comparison, a pie beside its meaning

Both elements go in one batch. The bar chart leaves room for a source line; the pie takes the
frame of the empty `right` column of `s2`.

```json deck_apply
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "addElement", "slide": "s1", "element": {"type": "chart", "x": 48, "y": 124, "w": 864, "h": 336,
      "chart": "bar", "categories": ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      "series": [
        {"name": "2025", "values": [310, 330, 360, 390, 420, 450]},
        {"name": "2026", "values": [420, 480, 560, 650, 760, 850]}
      ],
      "legend": "bottom", "dataLabels": true, "valueFormat": "#,##0", "valueAxisTitle": "Signups per month",
      "textStyle": {"font": "Arial", "size": 14, "color": "#52606D"}, "colors": ["#CBD2D9", "#2563EB"]}},
    {"op": "addElement", "slide": "s1", "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 464, "w": 864, "h": 28,
      "text": {"paragraphs": [{"runs": [{"text": "Source: product analytics, new accounts per month", "font": "Arial", "size": 12, "color": "#52606D"}]}], "valign": "bottom"}}},
    {"op": "addElement", "slide": "s2", "element": {"type": "chart", "x": 492, "y": 124, "w": 420, "h": 368,
      "chart": "pie", "categories": ["Search", "Referral", "Ads", "Social"],
      "series": [{"name": "Share of signups", "values": [0.4, 0.26, 0.22, 0.12]}],
      "legend": "bottom", "dataLabels": true, "valueFormat": "0%",
      "textStyle": {"font": "Arial", "size": 12, "color": "#52606D"},
      "colors": ["#2563EB", "#F59E0B", "#10B981", "#EF4444"]}}
  ]
}
```

```json result
{
  "created": [
    {"op": 0, "elements": ["e7"]},
    {"op": 1, "elements": ["e8"]},
    {"op": 2, "elements": ["e9"]}
  ],
  "diagnostics": []
}
```

The text beside the pie says what the shares mean; it does not list the four percentages again.
The source line is a shape with text: a text body spells out `font`, `size` and `color` in every
run.

### Horizontal bars for a ranking

```json deck_apply
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "addElement", "slide": "s3", "element": {"type": "chart", "x": 48, "y": 124, "w": 864, "h": 368,
      "chart": "bar", "direction": "horizontal", "categories": ["Ads", "Social", "Search", "Referral"],
      "series": [{"name": "Visit to signup", "values": [0.017, 0.023, 0.041, 0.062]}],
      "dataLabels": true, "valueFormat": "0.0%", "valueAxisTitle": "Share of visits that end in a signup",
      "textStyle": {"font": "Arial", "size": 14, "color": "#52606D"}, "colors": ["#2563EB"]}}
  ]
}
```

One series, so no legend. Categories run from the smallest value to the largest, which puts
"Referral" on top.

### Two measures: bars and a line on a second axis

```json deck_apply
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "addElement", "slide": "s4", "element": {"type": "chart", "x": 48, "y": 124, "w": 864, "h": 368,
      "chart": "bar", "categories": ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      "series": [
        {"name": "Media spend, $k", "values": [18, 20, 24, 27, 31, 34]},
        {"name": "Cost per signup, $", "values": [42.9, 41.7, 42.9, 41.5, 40.8, 40], "kind": "line", "axis": "secondary"}
      ],
      "legend": "bottom", "valueAxisTitle": "Spend, $k", "secondaryAxisTitle": "Cost per signup, $",
      "secondaryValueFormat": "0.0", "secondaryScale": {"min": 0, "max": 60},
      "textStyle": {"font": "Arial", "size": 14, "color": "#52606D"}, "colors": ["#2563EB", "#F59E0B"]}}
  ]
}
```

`secondaryScale` starts the line's axis at zero. Without it the axis zooms into 40–43 and a flat
cost looks like a swing. Only a line series may take the secondary axis, and only in a vertical
bar chart.

### A table

A table is a grid: `columns` are widths, each row has a `height` and exactly one cell per column.
The arithmetic is exact: the widths add up to `w` and the heights add up to `h`, or the batch is
rejected.

| Rows, with the header | Row height | Text size |
| --------------------- | ---------- | --------- |
| up to 6               | 48         | 18        |
| 7 to 9                | 40         | 16        |
| 10 or 11              | 32         | 14        |

More rows than that do not fit the content area: split the table over two slides or cut it to
the rows that matter. With a source line under the table the heights may add up to 336 at most,
which is one row less in each line of the table above.

```json deck_apply
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "addElement", "slide": "s5", "element": {"type": "table", "x": 48, "y": 124, "w": 864, "h": 240,
      "columns": [324, 180, 180, 180],
      "rows": [
        {"height": 48, "cells": [
          {"fill": {"color": "#2563EB"}, "text": {"valign": "middle", "paragraphs": [{"runs": [{"text": "Channel", "font": "Arial", "size": 18, "color": "#FFFFFF", "bold": true}]}]}},
          {"fill": {"color": "#2563EB"}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "Signups", "font": "Arial", "size": 18, "color": "#FFFFFF", "bold": true}]}]}},
          {"fill": {"color": "#2563EB"}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "Cost per signup", "font": "Arial", "size": 18, "color": "#FFFFFF", "bold": true}]}]}},
          {"fill": {"color": "#2563EB"}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "Conversion", "font": "Arial", "size": 18, "color": "#FFFFFF", "bold": true}]}]}}
        ]},
        {"height": 48, "cells": [
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"runs": [{"text": "Search", "font": "Arial", "size": 18, "color": "#1F2933", "bold": true}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "1,240", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "$38", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "4.1%", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}
        ]},
        {"height": 48, "cells": [
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"runs": [{"text": "Referral", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "820", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "$12", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "6.2%", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}
        ]},
        {"height": 48, "cells": [
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"runs": [{"text": "Ads", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "670", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "$71", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "1.7%", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}
        ]},
        {"height": 48, "cells": [
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"runs": [{"text": "Social", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "370", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "$44", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}},
          {"border": {"b": {"color": "#CBD2D9", "width": 0.75}}, "text": {"valign": "middle", "paragraphs": [{"align": "right", "runs": [{"text": "2.3%", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}
        ]}
      ]}}
  ]
}
```

What to notice:

- 324 + 180 + 180 + 180 = 864 = `w`; 5 × 48 = 240 = `h`.
- The header row is filled with the accent (here the theme's `accent1`) and takes white bold
  text; on a bright accent the header text is dark. Body cells carry only a
  bottom border in the `line` color: neighbouring cells that both set their shared border must
  set it identically, and one side per cell avoids that.
- Number columns are right-aligned, their headers too. The first column is the wide one.
- The row that the title is about ("Search") is bold. A table shows everything; the emphasis
  tells the audience where to look.
- A cell without text is `{}`. A cell that spans takes `colSpan` or `rowSpan`, and the positions
  it covers are `null`.
- Text that needs more than its row returns `text/overflow`: make the row taller or the text
  shorter. Cells do not shrink text.

## Change the data later

`updateElement` changes an element in two ways, and a field you do not touch stays as it is:

- **One place: a pointer.** A `set` key that starts with `/` is a JSON Pointer inside the
  element, positions from 0: `/series/1/values/5`, `/series/0/name`,
  `/rows/2/cells/1/text/paragraphs/0/runs/0/text`. It changes that value and keeps the rest of
  the field. Use it for a corrected number, a renamed series, one table cell.
- **A whole field: its name.** A key without `/` replaces the field. Use it when the shape of
  the data changes, because a pointer replaces an item that exists and never adds one. Fields
  that must agree go together:
  - a new category: `categories` and every series in `series`, and `colors` too for a pie;
  - a new series: `series` and `colors`;
  - a table's size: `w` with `columns`, `h` with `rows`.

Element ids come from `created`, or from `elements[].id` in `deck_outline`.

The outline shows a chart with its data, which is enough to write a pointer or a new `series`.
It shows a table as text only. To change a cell, read the table with `slide_get` and its id in
`elementIds`, and change the text of that cell's run with a pointer key. Do not send `rows`
back to change a cell: fills, borders and fonts are part of every cell, and a whole table is a
long call in which one wrong bracket fails the batch.

A seventh month is a new category, so `categories` and `series` go whole:

```json deck_apply
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "updateElement", "element": "e7", "set": {
      "categories": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul"],
      "series": [
        {"name": "2025", "values": [310, 330, 360, 390, 420, 450, 470]},
        {"name": "2026", "values": [420, 480, 560, 650, 760, 850, null]}
      ]}}
  ]
}
```

July 2026 is not known yet, so it is `null`: the bar is absent rather than zero. When it is
known, that one value goes in with a pointer: the second series, the seventh category.

```json deck_apply
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "updateElement", "element": "e7", "set": {"/series/1/values/6": 910}}
  ]
}
```

A pointer cannot add August: there is no category at position 7 to replace.

```json deck_apply fails=op/path-not-found
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "updateElement", "element": "e7", "set": {"/categories/7": "Aug"}}
  ]
}
```

```json result
{
  "error": {
    "code": "mcp/operation-failed",
    "diagnostics": [
      {"code": "op/path-not-found", "severity": "error", "path": "/0/set/~1categories~17"}
    ]
  }
}
```

The path names the key with `/` escaped as `~1`. Send `categories` and `series` whole, as for
July.

One cell of the table on `s5`: referrals brought 860 signups, not 820. The pointer names the
run of the cell in the third row, second column; its font, alignment and border stay.

```json deck_apply
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "updateElement", "element": "e12", "set": {"/rows/2/cells/1/text/paragraphs/0/runs/0/text": "860"}}
  ]
}
```

## Errors these elements return

The operation is well formed, but the deck it produces breaks a rule, so the path points into the
deck: slide index, then element index, both 0-based.

```json deck_apply fails=schema/chart-data
{
  "deckId": "d_Tn4vB1sLq9XcEw2R",
  "ops": [
    {"op": "updateElement", "element": "e9", "set": {
      "categories": ["Search", "Referral", "Ads", "Social", "Email"],
      "series": [{"name": "Share of signups", "values": [0.38, 0.25, 0.21, 0.11, 0.05]}]}}
  ]
}
```

```json result
{
  "error": {
    "code": "mcp/operation-failed",
    "diagnostics": [
      {"code": "schema/chart-data", "severity": "error", "path": "/slides/1/elements/2/colors", "message": "A pie chart has one color per category."}
    ]
  }
}
```

Five categories, four colors: send `colors` with a fifth color in the same `set`.

| Code                      | Cause                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema/chart-data`       | A series whose `values` differ in length from `categories`; `colors` of the wrong length; a pie with two series, a `null` or a negative value |
| `schema/table-grid`       | Widths that do not add up to `w`, heights that do not add up to `h`, a row with another number of cells than `columns`                        |
| `op/invalid` at a color   | A color that is not `#RRGGBB` in upper case: lower case, a name, or a `$theme` reference                                                      |
| `op/unknown-slide`        | The slide was created in this same batch; add its elements in the next one                                                                    |
| `schema/unknown-field`    | A field the chart type does not have: `direction` on a line chart, axis titles on a pie                                                       |
| `op/path-not-found`       | A pointer key through a place the element does not have: a position past the end of an array, a run the cell does not have                    |
| `op/invalid-path`         | A key and a key inside it in one `set` (`series` and `/series/0/name`), or a pointer segment `-`                                              |
| `text/overflow` (warning) | Cell or shape text does not fit its box                                                                                                       |

## Mind the neighbours

- `replaceSlide` rebuilds a slide from its layout and deletes every element added with
  `addElement`. To reword the title of a chart slide use `setSlot`.
- An element stays where you put it. If you later fill the column it sits in, the text and the
  element overlap, and no diagnostic says so.
