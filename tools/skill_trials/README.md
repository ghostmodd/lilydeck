# Trials of the agent skills

`packages/mcp/test/skills.test.ts` proves that the examples in [`skills/`](../../skills) are true
to the server. It cannot tell whether an agent that reads the skills makes a better deck. A trial
does: an agent gets the tools, the skills and a short request, builds a deck, and a person looks at
the result.

Run trials on a small model (Haiku). A strong model hides the problems: it applies the whole look
and reads between the lines, where a small one skips whatever reads as optional or costs an extra
call. Skills that work for the small model work for the large one.

## Tools

- `call_tool.ts` calls one tool of the built server over stdio and prints the result. It is the
  hands of a trial agent that has no MCP client of its own. Each trial has its own home
  (`LILIDECK_TRIAL_HOME`) with the decks in `data/` and the workspace in `files/`.
- `contact_sheet.ts` renders all slides of a deck from a trial home into one HTML page.

```sh
pnpm --filter lilideck run build && pnpm --filter lilideck-mcp run build

export LILIDECK_TRIAL_HOME=/tmp/trials/a          # one directory per trial
node tools/skill_trials/call_tool.ts --list > /tmp/trials/tools.md
node tools/skill_trials/call_tool.ts template_describe '{}'
node tools/skill_trials/call_tool.ts deck_create @/tmp/trials/a/args/01.json

node tools/skill_trials/contact_sheet.ts /tmp/trials/a <deckId> /tmp/trials/a/sheet.html
```

## A trial

1. Build both packages and dump the tool list (`--list`): it is what an MCP client shows an agent.
2. Give a fresh agent on the small model this brief, and nothing about the repository:
   - it is an assistant connected to the lilideck MCP server, and calls tools through
     `call_tool.ts` with the home of this trial, one run per call, arguments from numbered files,
     the output of each call saved next to its arguments;
   - the tool list from step 1;
   - for a trial with skills: the name, description and path of every `SKILL.md`, with the rule of
     a real client: "read a skill in full when its description matches what you are about to do";
   - it reads no other file and asks no questions;
   - the request, the way a user would type it;
   - the report to return: the deck id, every call in order with its outcome, and what in the
     skills or tools was unclear or had to be guessed.
3. Render the deck with `contact_sheet.ts` and look at it. Read the report: what the agent found
   unclear is the list of edits for the skill.
4. Compare with a baseline: the same request, the same model, no skills.

Requests that have earned their place:

| Request                                                              | What it shows                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------ |
| A report with numbers, a table and a picture file, no word on design | story, charts, cards, the default look                 |
| A topic with no material                                             | whether facts get invented                             |
| A deck in named brand colors and a named style                       | that the skills do not lock the look to their examples |
| A deck with only a mood ("warm, not office-like")                    | palette and devices chosen by the agent                |
| Five edits to a deck from an earlier trial, in a new conversation    | reading first, smallest operations, table editing      |

What to look at on the sheet: titles that state a message; a summary after the opening; no slide
that repeats its chart in text; nothing invented; pages of different kinds that look different;
text that is readable on its background; no blue left when other colors were asked for.

A trial agent that re-runs a command re-sends the call: `deck_apply` is not idempotent, and a
repeated batch duplicates its elements. Tell the agent to run each call once and read the saved
output instead.
