---
name: lilideck-backgrounds-decor
description: Gives a lilideck deck its look with slide backgrounds and decoration, in the default theme or in any colors and style the user asks for - background color or picture, light text on a dark slide, accent rules, bands, frames, panels behind a column, cards with key numbers or steps. Use when a lilideck deck is built and looks bare, or when the user asks for brand colors, another palette, a background, a cover picture, a darker, brighter, stricter or more playful look, or highlighted numbers. Read it before the first updateSlide background or decorative addElement.
---

# Backgrounds and decoration in lilideck

The built-in template is plain on purpose: white slides, dark text, one accent bar on the title
and section slides. Backgrounds and a few rectangles turn that into a deck with a rhythm: the
audience sees at a glance which slide opens a part, which one carries the content and where to
look.

Two kinds of things live here, and they go in at different moments:

- **Cards** with key numbers or steps are content. Add them in the batch that adds charts and
  tables.
- **Backgrounds, frame devices and panels** are decoration. Add them last, when the text, charts,
  tables and cards are in place, as one batch.

## Whose look it is

1. **The user's.** Colors they name, a brand, a mood ("strict", "warm", "dark"), a deck they
   point to: build the palette and choose the devices from that. The examples below show one
   default look and one look made to order; neither is the look to copy when the user asked for
   another.
2. **The host template's.** If the server has its own template (not `default`), it owns the
   look: add decoration only when the user asks.
3. **Nobody's yet.** With `default` and no wishes from the user, use the default look below.

## What there is to work with

- `updateSlide` with `set.background`: `{"color": "#RRGGBB"}` or `{"image": assetId}`.
- Rectangles: `{"type": "shape", "geometry": "rect"}` with `fill` (`color`, `opacity`), `stroke`
  (`color`, `width`), `rotation` and optional `text`. `rect` is the only geometry in this version:
  a line is a thin rectangle, a square turned by 45 is a diamond, and there are no circles,
  rounded corners, gradients or shadows.
- Text in a rectangle is a text body as in the description of `deck_apply`. Two fields it does
  not list are useful for cards: `inset` `{l, t, r, b}` on the body (the padding, 7.2 and 3.6 by
  default) and `spaceAfter` on a paragraph.
- Pictures as elements, with `crop`, `opacity` and `"mask": "ellipse"` for a round picture.
- `at` in `addElement` is the place in the stacking order, `0` at the bottom. Decoration goes in
  with `"at": 0`, under the text; without `at` an element lands on top.

Colors are literal `#RRGGBB` values in upper case.

The server checks none of this. Nothing warns about white text on a white slide, a band across
the title or a card off the edge. Work from the slot frames in `template_describe`.

## The palette

Every color in the deck plays one of six roles. Fill the roles once, then use nothing else.

| Role                                 | Default look (`theme.colors`)              | With the user's colors                  |
| ------------------------------------ | ------------------------------------------ | --------------------------------------- |
| Page                                 | `background` `#FFFFFF`                     | white, or their lightest color          |
| Dark page: opening, sections         | `text` `#1F2933`                           | their darkest color                     |
| Accent: rules, bars, the card to see | `accent1` `#2563EB`                        | their main color                        |
| Tint: panels, cards, a quiet page    | `surface` `#F5F7FA`                        | a near-white of their hue, or `surface` |
| Text on light                        | `text` `#1F2933`, second `muted` `#52606D` | the same, unless they name one          |
| Text on dark                         | `#FFFFFF`, second `line` `#CBD2D9`         | `#FFFFFF`                               |

Whether text is readable on a color is arithmetic, not taste. Take the color's brightness,
`0.3 × R + 0.6 × G + 0.1 × B` with the channels as 0–255:

- under 100: white text;
- over 140: dark text;
- between: no text on it. Use the color for rules, bars and chart series.

`#2563EB` is 0.3 × 37 + 0.6 × 99 + 0.1 × 235 = 94: white text. `#F97316` is 146: dark text.
`#EF4444` is 119: no text.

Text in a color of its own, such as a brand yellow subtitle, is safe only near the extremes: a
color brighter than 180 on a dark page, or darker than 60 on a light page. Otherwise keep text
white or dark and put the color into shapes.

With the user's colors the default blue must not stay anywhere. Recolor the accent bar of the
`title` and `section` layouts (their first element) with `updateElement`, or take it out with
`removeElement`, and give charts and table headers the same palette (`lilideck-charts-tables`).

## One treatment per kind of slide

Decoration marks the kind of slide. Every slide of one kind gets the same treatment, and the
strong backgrounds go to the few slides that structure the deck.

When the user asked for nothing about the look, the default look is this whole list, sent as
one batch. A deck whose opening and sections stayed white has not got it.

| Kind of slide                                           | Treatment                               | Operations per slide                                                     |
| ------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------ |
| Opening; a closing slide made with the `title` layout   | Dark page, white title, light subtitle  | `updateSlide`, then `updateElement` for the title and for the subtitle   |
| Section                                                 | Accent page, white bar, white text      | `updateSlide`, then `updateElement` for the bar, the title, the subtitle |
| Content, charts, tables; a closing slide that is a list | Page color and the rule under the title | one `addElement`                                                         |
| Quotation                                               | Tint page                               | `updateSlide`                                                            |
| Key numbers, steps                                      | Cards on the page color                 | added earlier, with the content                                          |

Another look changes the entries of this table, not the method: decide it for the whole deck
before the first operation, and apply every row of it.

## Devices

A vocabulary for the frame of a slide, with frames for the 960 × 540 slide of `default`. All go
in with `"at": 0`.

| Device                       | Rectangles: x, y, w, h                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| Rule under the title         | 48, 106, 64, 4 in the accent                                                                |
| Header band                  | 0, 0, 960, 116 in the tint or another light palette color, and 0, 116, 960, 3 in the accent |
| Side bar                     | 0, 0, 16, 540 in the accent: the bar of the title and section layouts                       |
| Bottom band                  | 0, 516, 960, 24 in the accent or the dark color                                             |
| Outline frame                | 24, 24, 912, 492 with a `stroke` of 1.5 and no fill                                         |
| Turned squares, opening only | 700, −150, 420, 420 and 790, 330, 300, 300 with `"rotation": 45`, `opacity` 0.25–0.5        |
| Panel behind a column        | the slot's frame grown by 12 on each side, in the tint                                      |
| Veil over a picture          | 0, 0, 960, 540 in the dark color, `opacity` 0.6–0.75                                        |

Which to pick follows the mood: thin rules, an outline frame and outlined cards read strict;
dark and accent pages, bands and filled cards read bold; tinted pages and turned squares read
warm. A device of your own is fine when it stays clear of the text frames or lies flat under
them.

Restraint is part of the method: one accent, one frame device for all content slides, at most
two decorative elements on a slide. Never recolor a slide that carries a chart, a table or a
long list: their text keeps its dark color.

## Example: the default look

The deck, content first:

```json deck_create
{
  "title": "Bike share season report",
  "ops": [
    {"op": "addSlide", "layout": "title", "slots": {"title": "City bike share: the first season", "subtitle": "Report to the transport committee · November 2026"}},
    {"op": "addSlide", "layout": "section", "slots": {"title": "How the season went", "subtitle": "April to October 2026"}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "The season in three numbers"}},
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "Riders use the bikes for short daily trips", "body": [
      {"text": "Three trips in four are under 15 minutes", "children": ["The median trip is 12 minutes"]},
      {"text": "Weekday peaks are at 8 and 18 o'clock", "children": ["Commuters, not tourists, are the core riders"]},
      {"text": "The busiest docks are at the two rail stations", "children": ["They ran empty on 41 mornings"]}
    ]}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "More docks, or bikes without docks",
      "left": "**More docks**\nTwelve new docks at the stations.\nFour months of permits and building.",
      "right": "**A free-floating zone, proposed**\nBikes parked in marked zones.\nReady by April, at a third of the cost."}},
    {"op": "addSlide", "layout": "quote", "slots": {"quote": "I sold my second car in June.", "author": "A rider, October survey"}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "Next season in four steps"}},
    {"op": "addSlide", "layout": "title", "slots": {"title": "Thank you", "subtitle": "Questions: bikes@example.org"}}
  ]
}
```

```json result
{
  "deckId": "d_Lw9eR4cZt6PuJy1D",
  "created": [
    {"op": 0, "slide": "s1", "elements": ["e1", "e2", "e3"]},
    {"op": 1, "slide": "s2", "elements": ["e4", "e5", "e6"]},
    {"op": 2, "slide": "s3", "elements": ["e7"]},
    {"op": 3, "slide": "s4", "elements": ["e8", "e9"]},
    {"op": 4, "slide": "s5", "elements": ["e10", "e11", "e12"]},
    {"op": 5, "slide": "s6", "elements": ["e13", "e14"]},
    {"op": 6, "slide": "s7", "elements": ["e15"]},
    {"op": 7, "slide": "s8", "elements": ["e16", "e17", "e18"]}
  ]
}
```

On the `title` and `section` slides the first element (`e1`, `e4`, `e16`) is the layout's accent
bar; the slot texts follow in slot order. Keep `created`: the outline lists slot content under
`slots` without element ids, so `created` and `slide_get` are the only places that give the id
of a title or a body.

### Cards for key numbers and for steps

One to four standalone numbers read better as cards than as a chart or a list. Parts of one
whole are a pie instead, and a deck where every slide is cards is as flat as one where every
slide is a list: keep cards to the one or two slides whose numbers the audience must remember.
The slide is a title-only slide; the cards share the content width with a gap of 24:

`w = (864 − 24 × (n − 1)) / n` and `x = 48 + i × (w + 24)`: 420 wide for two cards, 272 for
three, 198 for four.

```json deck_apply
{
  "deckId": "d_Lw9eR4cZt6PuJy1D",
  "ops": [
    {"op": "addElement", "slide": "s3", "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 188, "w": 272, "h": 240, "fill": {"color": "#F5F7FA"},
      "text": {"valign": "middle", "paragraphs": [
        {"align": "center", "runs": [{"text": "184,000", "font": "Arial", "size": 54, "color": "#2563EB", "bold": true}]},
        {"align": "center", "runs": [{"text": "trips in seven months", "font": "Arial", "size": 18, "color": "#52606D"}]}]}}},
    {"op": "addElement", "slide": "s3", "element": {"type": "shape", "geometry": "rect", "x": 344, "y": 188, "w": 272, "h": 240, "fill": {"color": "#F5F7FA"},
      "text": {"valign": "middle", "paragraphs": [
        {"align": "center", "runs": [{"text": "12 min", "font": "Arial", "size": 54, "color": "#2563EB", "bold": true}]},
        {"align": "center", "runs": [{"text": "median trip", "font": "Arial", "size": 18, "color": "#52606D"}]}]}}},
    {"op": "addElement", "slide": "s3", "element": {"type": "shape", "geometry": "rect", "x": 640, "y": 188, "w": 272, "h": 240, "fill": {"color": "#F5F7FA"},
      "text": {"valign": "middle", "paragraphs": [
        {"align": "center", "runs": [{"text": "96%", "font": "Arial", "size": 54, "color": "#2563EB", "bold": true}]},
        {"align": "center", "runs": [{"text": "of bikes in service on an average day", "font": "Arial", "size": 18, "color": "#52606D"}]}]}}},

    {"op": "addElement", "slide": "s7", "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 208, "w": 198, "h": 200, "fill": {"color": "#F5F7FA"},
      "text": {"valign": "top", "inset": {"l": 16, "t": 16, "r": 16, "b": 16}, "paragraphs": [
        {"spaceAfter": 8, "runs": [{"text": "November", "font": "Arial", "size": 24, "color": "#2563EB", "bold": true}]},
        {"runs": [{"text": "Service every bike and count the losses", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}},
    {"op": "addElement", "slide": "s7", "element": {"type": "shape", "geometry": "rect", "x": 270, "y": 208, "w": 198, "h": 200, "fill": {"color": "#F5F7FA"},
      "text": {"valign": "top", "inset": {"l": 16, "t": 16, "r": 16, "b": 16}, "paragraphs": [
        {"spaceAfter": 8, "runs": [{"text": "January", "font": "Arial", "size": 24, "color": "#2563EB", "bold": true}]},
        {"runs": [{"text": "Committee decides on the free-floating zone", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}},
    {"op": "addElement", "slide": "s7", "element": {"type": "shape", "geometry": "rect", "x": 492, "y": 208, "w": 198, "h": 200, "fill": {"color": "#F5F7FA"},
      "text": {"valign": "top", "inset": {"l": 16, "t": 16, "r": 16, "b": 16}, "paragraphs": [
        {"spaceAfter": 8, "runs": [{"text": "March", "font": "Arial", "size": 24, "color": "#2563EB", "bold": true}]},
        {"runs": [{"text": "Mark the zones and update the app", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}},
    {"op": "addElement", "slide": "s7", "element": {"type": "shape", "geometry": "rect", "x": 714, "y": 208, "w": 198, "h": 200, "fill": {"color": "#2563EB"},
      "text": {"valign": "top", "inset": {"l": 16, "t": 16, "r": 16, "b": 16}, "paragraphs": [
        {"spaceAfter": 8, "runs": [{"text": "April", "font": "Arial", "size": 24, "color": "#FFFFFF", "bold": true}]},
        {"runs": [{"text": "The second season opens", "font": "Arial", "size": 18, "color": "#FFFFFF"}]}]}}}
  ]
}
```

A number card is centered: the number in the accent, a label under it. A step card is
top-aligned with padding: a heading, then one line of text. The card to look at is filled with
the accent and takes the text color the brightness rule gives. Text that does not fit a card
returns `text/overflow`: shorten it ("184k") or use fewer cards, because shapes do not shrink
text.

### A dark opening and an accent section

Slot text takes its color from the template, so a dark page needs the text recolored: one
`updateElement` per text element, with a pointer key in `set` for the color of each run. Only
the color changes: the words, `bold`, `valign`, the alignment and a size the slot shrank stay.

A slot's text has one paragraph per line you wrote (a `\n`, a list item), counted from 0, and a
line without markup is one run. A one-line title takes `/text/paragraphs/0/runs/0/color`; a
subtitle of two lines also `/text/paragraphs/1/runs/0/color`. Markup (`**bold**`, a link) can
split a line into several runs: for such a line, and for text you did not write, read the slide
with `slide_get` and give every run a key.

The element ids are in `created`, in this order: on a `title` or `section` slide the bar, the
title, the subtitle; on a `quote` slide the quote, the author.

One batch recolors the opening and the section:

```json deck_apply
{
  "deckId": "d_Lw9eR4cZt6PuJy1D",
  "ops": [
    {"op": "updateSlide", "slide": "s1", "set": {"background": {"color": "#1F2933"}}},
    {"op": "updateElement", "element": "e2", "set": {"/text/paragraphs/0/runs/0/color": "#FFFFFF"}},
    {"op": "updateElement", "element": "e3", "set": {"/text/paragraphs/0/runs/0/color": "#CBD2D9"}},

    {"op": "updateSlide", "slide": "s2", "set": {"background": {"color": "#2563EB"}}},
    {"op": "updateElement", "element": "e4", "set": {"fill": {"color": "#FFFFFF"}}},
    {"op": "updateElement", "element": "e5", "set": {"/text/paragraphs/0/runs/0/color": "#FFFFFF"}},
    {"op": "updateElement", "element": "e6", "set": {"/text/paragraphs/0/runs/0/color": "#FFFFFF"}}
  ]
}
```

On the accent page the accent bar would vanish, so it turns white. A later `setSlot` on these
slots keeps the new color.

Recolor only slides with a line or two of text: the opening, sections, a quotation, the closing.
A list takes a key per item, and a link keeps its own color, which a dark page swallows.

### One frame device for every content slide, a tint for the quotation, a panel

The same rule goes onto each content slide. The quotation gets the tint and an oversized
quotation mark as a text shape above the quote. The proposed option on `s5` gets a panel: the
frame of the `right` slot grown by 12, with an accent edge lying on it.

```json deck_apply
{
  "deckId": "d_Lw9eR4cZt6PuJy1D",
  "ops": [
    {"op": "addElement", "slide": "s3", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 106, "w": 64, "h": 4, "fill": {"color": "#2563EB"}}},
    {"op": "addElement", "slide": "s4", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 106, "w": 64, "h": 4, "fill": {"color": "#2563EB"}}},
    {"op": "addElement", "slide": "s5", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 106, "w": 64, "h": 4, "fill": {"color": "#2563EB"}}},
    {"op": "addElement", "slide": "s7", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 106, "w": 64, "h": 4, "fill": {"color": "#2563EB"}}},

    {"op": "updateSlide", "slide": "s6", "set": {"background": {"color": "#F5F7FA"}}},
    {"op": "addElement", "slide": "s6", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 120, "y": 56, "w": 140, "h": 150,
      "text": {"valign": "top", "inset": {"l": 0, "t": 0, "r": 0, "b": 0}, "paragraphs": [{"runs": [{"text": "“", "font": "Arial", "size": 120, "color": "#CBD2D9", "bold": true}]}]}}},

    {"op": "addElement", "slide": "s5", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 480, "y": 112, "w": 444, "h": 392, "fill": {"color": "#F5F7FA"}}},
    {"op": "addElement", "slide": "s5", "at": 1, "element": {"type": "shape", "geometry": "rect", "x": 480, "y": 112, "w": 4, "h": 392, "fill": {"color": "#2563EB"}}}
  ]
}
```

A tint needs no recoloring: dark text stays readable on it.

### A picture as the background

A picture behind text needs a veil, added with `"at": 0`. The background is not an element, so
the veil lies between the picture and everything else. The text is recolored as on the dark
opening.

```json asset_add
{"deckId": "d_Lw9eR4cZt6PuJy1D", "file": "riverside.png"}
```

```json deck_apply
{
  "deckId": "d_Lw9eR4cZt6PuJy1D",
  "ops": [
    {"op": "updateSlide", "slide": "s8", "set": {"background": {"image": "74e2149a79006d0d9ebc95976dc251ea"}}},
    {"op": "addElement", "slide": "s8", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 0, "y": 0, "w": 960, "h": 540, "fill": {"color": "#1F2933", "opacity": 0.7}}},
    {"op": "updateElement", "element": "e17", "set": {"/text/paragraphs/0/runs/0/color": "#FFFFFF"}},
    {"op": "updateElement", "element": "e18", "set": {"/text/paragraphs/0/runs/0/color": "#FFFFFF"}}
  ]
}
```

A background picture is stretched to the slide: use one with the slide's proportions (16:9 in
`default`), or the picture is distorted. You cannot see it, so use a picture only when the user
named it and said what it shows.

## Example: a look the user asked for

Request: "Our colors are forest green #14532D and orange #F97316. Make it warm, no black slides."

The palette, role by role: dark page `#14532D` (brightness 60, white text); accent `#F97316`
(146, dark text on it); tint `#F7F5F0`, a warm near-white; text as in the default look. The
treatment: a green opening with turned squares, a bottom band on content slides, outlined cards,
a tinted section inside an outline frame. No blue is left: the layout bars turn orange.

```json deck_create
{
  "title": "Community garden report",
  "ops": [
    {"op": "addSlide", "layout": "title", "slots": {"title": "Community garden: the first year", "subtitle": "Report to the neighbourhood council · March 2027"}},
    {"op": "addSlide", "layout": "title-content", "slots": {"title": "The garden fed forty families", "body": [
      {"text": "Sixty beds were planted by April", "children": ["Every bed had a household by June"]},
      {"text": "The harvest reached 1.2 tonnes", "children": ["A third went to the food bank"]},
      {"text": "Volunteers gave 900 hours", "children": ["Most of them on Saturday mornings"]}
    ]}},
    {"op": "addSlide", "layout": "two-columns", "slots": {"title": "The year in three numbers"}},
    {"op": "addSlide", "layout": "section", "slots": {"title": "Plans for the second year", "subtitle": "What we ask the council for"}}
  ]
}
```

```json result
{
  "deckId": "d_Gm2xK7hVa4NsQe8B",
  "created": [
    {"op": 0, "slide": "s1", "elements": ["e1", "e2", "e3"]},
    {"op": 1, "slide": "s2", "elements": ["e4", "e5"]},
    {"op": 2, "slide": "s3", "elements": ["e6"]},
    {"op": 3, "slide": "s4", "elements": ["e7", "e8", "e9"]}
  ]
}
```

The cards, with the content: outlined in the accent instead of filled, the number in the green.
The third card is the one to look at, so it is filled; orange is bright, and its text is dark.

```json deck_apply
{
  "deckId": "d_Gm2xK7hVa4NsQe8B",
  "ops": [
    {"op": "addElement", "slide": "s3", "element": {"type": "shape", "geometry": "rect", "x": 48, "y": 188, "w": 272, "h": 240, "stroke": {"color": "#F97316", "width": 2},
      "text": {"valign": "middle", "paragraphs": [
        {"align": "center", "runs": [{"text": "60", "font": "Arial", "size": 54, "color": "#14532D", "bold": true}]},
        {"align": "center", "runs": [{"text": "beds, all taken by June", "font": "Arial", "size": 18, "color": "#52606D"}]}]}}},
    {"op": "addElement", "slide": "s3", "element": {"type": "shape", "geometry": "rect", "x": 344, "y": 188, "w": 272, "h": 240, "stroke": {"color": "#F97316", "width": 2},
      "text": {"valign": "middle", "paragraphs": [
        {"align": "center", "runs": [{"text": "1.2 t", "font": "Arial", "size": 54, "color": "#14532D", "bold": true}]},
        {"align": "center", "runs": [{"text": "of vegetables harvested", "font": "Arial", "size": 18, "color": "#52606D"}]}]}}},
    {"op": "addElement", "slide": "s3", "element": {"type": "shape", "geometry": "rect", "x": 640, "y": 188, "w": 272, "h": 240, "fill": {"color": "#F97316"},
      "text": {"valign": "middle", "paragraphs": [
        {"align": "center", "runs": [{"text": "900", "font": "Arial", "size": 54, "color": "#1F2933", "bold": true}]},
        {"align": "center", "runs": [{"text": "volunteer hours", "font": "Arial", "size": 18, "color": "#1F2933"}]}]}}}
  ]
}
```

The decoration, last and in one batch. The opening's text is recolored as above, in the user's
colors:

```json deck_apply
{
  "deckId": "d_Gm2xK7hVa4NsQe8B",
  "ops": [
    {"op": "updateSlide", "slide": "s1", "set": {"background": {"color": "#14532D"}}},
    {"op": "updateElement", "element": "e1", "set": {"fill": {"color": "#F97316"}}},
    {"op": "updateElement", "element": "e2", "set": {"/text/paragraphs/0/runs/0/color": "#FFFFFF"}},
    {"op": "updateElement", "element": "e3", "set": {"/text/paragraphs/0/runs/0/color": "#F7F5F0"}},
    {"op": "addElement", "slide": "s1", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 700, "y": -150, "w": 420, "h": 420, "rotation": 45, "fill": {"color": "#F97316", "opacity": 0.25}}},
    {"op": "addElement", "slide": "s1", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 790, "y": 330, "w": 300, "h": 300, "rotation": 45, "fill": {"color": "#F97316", "opacity": 0.5}}},

    {"op": "addElement", "slide": "s2", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 0, "y": 516, "w": 960, "h": 24, "fill": {"color": "#14532D"}}},
    {"op": "addElement", "slide": "s3", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 0, "y": 516, "w": 960, "h": 24, "fill": {"color": "#14532D"}}},

    {"op": "updateSlide", "slide": "s4", "set": {"background": {"color": "#F7F5F0"}}},
    {"op": "updateElement", "element": "e7", "set": {"fill": {"color": "#F97316"}}},
    {"op": "addElement", "slide": "s4", "at": 0, "element": {"type": "shape", "geometry": "rect", "x": 24, "y": 24, "w": 912, "h": 492, "stroke": {"color": "#14532D", "width": 1.5}}}
  ]
}
```

What stayed the same between the two looks is the method: one treatment per kind of slide, six
palette roles, the brightness rule for text, one frame device, text recolored run by run.
What changed is every value. A third look changes them again.

## After the deck is decorated

- Send a decoration batch once. A repeated `addElement` puts a second rectangle on the first,
  and nothing reports it; the duplicates then show up in `slide_list` as a higher count of
  shapes on the slide.
- `replaceSlide` resets the slide to its layout: the background returns to the template's and
  every decorative element is deleted. Apply the treatment again.
- A slide added later is bare. Give it its kind's treatment in the next batch, once its id is
  known.
- `setSlot` keeps the decoration and the recolored text.
- Text in a shape is not refitted: watch for `text/overflow` after every change to a card.
- If you filled a column that a panel or a card sits behind, check the frames again: overlap is
  not reported.
