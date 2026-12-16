# Skills for agents that use lilydeck-mcp

The tool descriptions of [`lilydeck-mcp`](../packages/mcp) tell an agent how to call the tools.
These skills tell it how to make a good deck with them: how to plan the story, which layout fits
which content, how much text a slot holds, where a chart goes, what a diagnostic asks for.

Each skill is an [Agent Skill](https://agentskills.io): a folder with a `SKILL.md` whose front
matter (`name`, `description`) tells the client when to load it.

| Skill                                                             | The agent reads it when                                          |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| [lilydeck-create-deck](lilydeck-create-deck/SKILL.md)             | it builds a deck from scratch; this is the entry point           |
| [lilydeck-charts-tables](lilydeck-charts-tables/SKILL.md)         | the deck needs a chart or a table                                |
| [lilydeck-backgrounds-decor](lilydeck-backgrounds-decor/SKILL.md) | the deck needs backgrounds, accents, cards with numbers or steps |
| [lilydeck-edit-deck](lilydeck-edit-deck/SKILL.md)                 | it changes a deck that exists, or an imported pptx               |

The examples use the built-in template `default`. With a host template the method stays the same
and the names and frames come from `template_describe`.

## Install

The server does not serve the skills; they go into the client next to the server's entry.

- **Claude Code**: copy the folders into `~/.claude/skills/` (every project) or into
  `.claude/skills/` of one project.

  ```sh
  mkdir -p ~/.claude/skills && cp -R skills/lilydeck-* ~/.claude/skills/
  ```

- **Claude Desktop and claude.ai**: zip each folder and upload it in the skills settings.
- **Another client that reads Agent Skills**: point it at these folders.
- **A client without skills**: put the text of `lilydeck-create-deck/SKILL.md` into the system
  prompt of the agent, and the other three if the context allows.

## The examples are tests

Every example is a literal tool call, marked in the info string of its code block:

| Info string                    | Meaning                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| `json <tool>`                  | arguments of a call that succeeds with no diagnostics except `op/slot-unfilled`      |
| `json <tool> reports=<code>,…` | a call that succeeds with exactly these diagnostic codes                             |
| `json <tool> fails=<code>`     | a call that fails with this error code, or with a diagnostic of this code            |
| `json result`                  | a part of the result of the call above it                                            |

`packages/mcp/test/skills.test.ts` replays the marked calls of each file in order through a real
MCP client and compares the shown results. Run it with `pnpm --filter lilydeck-mcp test`.

When you write an example:

- deck ids and asset ids are placeholders: a deck id stands for the deck made by the latest
  `deck_create` or `deck_import` above it in the file, an asset id for the latest `asset_add`;
- slide and element ids are real: they are what the server gives in that place of the story;
- a file named by `asset_add` exists in the test workspace as a 1200×800 PNG; a pptx exists once
  an earlier `deck_export` of the file wrote it;
- a result block shows only the fields worth noticing, but arrays in it are complete.

A change to a tool, a diagnostic or the built-in template that breaks an example is fixed
together with the skill.

## Trials

The test shows that the examples are true, not that the skills help. For that, run a trial: an
agent on a small model gets the tools, the skills and a short request, and you look at the deck.
The wrapper, the renderer and the procedure are in
[`tools/skill_trials`](../tools/skill_trials/README.md).
