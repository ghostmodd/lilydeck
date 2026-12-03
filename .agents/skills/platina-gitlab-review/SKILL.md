---
name: gitlab-review
description: Complete workflow for creating GitLab MR inline comments via glab CLI. Covers diff_refs extraction, line number calculation in unified diffs, JSON payload construction for added/removed/modified lines, and API publishing. Use when automating code review feedback or posting programmatic inline suggestions.
---

# GitLab MR Inline Comment — Skill

## Temporary Diff Storage

Large diffs should be saved to `tmp/` (project root) for analysis instead of keeping them in context:

```bash
# Save diff to temp for reference
glab mr diff {MR_ID} --color=never > tmp/mr{MR_ID}.diff

# Read the saved diff when needed (or use your agent's file-reading tool)
cat tmp/mr{MR_ID}.diff
```

The `tmp/` directory is git-ignored and safe for temporary artifacts. Clean up after publishing comments.

---

## Full Workflow: MR Review & Inline Comment Publishing

### Step 0: Fetch MR Data

```bash
# Get SHA values from diff_refs (glab mr view does NOT show diff_refs!)
glab api "/projects/{PROJECT_ID}/merge_requests/{MR_ID}"
# In response, locate:
# "diff_refs": {
#   "base_sha": "5ef3d475c8d0aa4c803a1509f7546576a2ff1c53",
#   "head_sha": "afcc3f67d11101a0eba5a9d2733446727891dea0",
#   "start_sha": "8e1ed4d4be05f1d8fd6d464267b3140ecda0fcd0"
# }

# Fetch diff for change analysis
glab mr diff {MR_ID}
```

**Critical:** `glab mr view {MR_ID}` does NOT include `diff_refs`. Always use `glab api`.

---

### Step 1: Determine Exact Line Numbers in Diff

Inline comments can **only** be posted on lines that are **changed in the diff** (lines starting with `+` or `-`). Context lines (no prefix) are **NOT valid**.

**Use the automated parser instead of manual line counting:**

The parser lives at `scripts/parser.ts` adjacent to this SKILL.md (`harness/gitlab-review/scripts/parser.ts` from the project root). Run commands from the project root.

```bash
# Parse diff and get exact line numbers for all changed lines
tsx harness/gitlab-review/scripts/parser.ts tmp/mr{MR_ID}.diff

# Also generate JSON payloads (with placeholder bodies) for review
tsx harness/gitlab-review/scripts/parser.ts tmp/mr{MR_ID}.diff --json --refs=BASE_SHA,HEAD_SHA,START_SHA
```

The parser outputs a table like:
```
  added    new_line=30      │ oldEmail: string
  removed  old_line=75      │ data: user,
```

This replaces manual hunk parsing — the script handles `@@ -OLD +NEW @@` header math, cursor tracking for inserted/deleted lines, and prefix detection.

**Fallback (manual):** For quick queries on a specific line, use:
```bash
glab mr diff {MR_ID} --color=never | findstr /N "keyword"
# On Linux: glab mr diff {MR_ID} | grep -n "keyword"
```

**Common mistake:** If you post on a context line (no `+`/`-` prefix), GitLab returns `line_code can't be blank`.

---

### Step 2: Build JSON Payload for Comment

**Option A — Use parser + manual body:** Run parser with `--json --refs=...` to get pre-built position objects in `tmp/mr-review-payloads.json`, then edit the `body` field for each payload.

**Option B — Write JSON by hand from parser output:** Use the line numbers from the parser report to construct payloads:

For **added/modified lines** (use `new_line`):
```json
{
  "body": "**[Severity]** Issue description\n\nSuggested fix:\n```ts\ncode\n```",
  "position": {
    "base_sha": "5ef3d475c8d0aa4c803a1509f7546576a2ff1c53",
    "head_sha": "afcc3f67d11101a0eba5a9d2733446727891dea0",
    "start_sha": "8e1ed4d4be05f1d8fd6d464267b3140ecda0fcd0",
    "new_line": 130,
    "old_path": "src/routes/(authorized)/datasets/[id]/_settings/controller.ts",
    "new_path": "src/routes/(authorized)/datasets/[id]/_settings/controller.ts",
    "position_type": "text"
  }
}
```

For **removed lines** (use `old_line`, omit `new_line`):
```json
{
  "body": "**[Severity]** Issue description",
  "position": {
    "base_sha": "...",
    "head_sha": "...",
    "start_sha": "...",
    "old_line": 153,
    "old_path": "src/path/to/file.ts",
    "new_path": "src/path/to/file.ts",
    "position_type": "text"
  }
}
```

**Critical:** Do NOT include `new_line` for removed lines (or set to `null`). GitLab will return `line_code can't be blank`.

---

### Step 3: Publish Comment

```bash
glab api "/projects/{PROJECT_ID}/merge_requests/{MR_ID}/discussions" \
  --method POST \
  --input .glab-comment.json \
  --header "Content-Type: application/json"
```

`PROJECT_ID = 427` for `platina-main`.

---

### Step 4: Cleanup

Delete temporary JSON files after successful publishing.

---

## Critical Rules

1. **`position_type`**: always `"text"`
2. **`new_line`**: only for lines present in the **new** file version (added/modified)
3. **`old_line`**: only for lines present in the **old** file version (removed/modified)
4. **For removed lines**: use ONLY `old_line` (omit `new_line`)
5. **`old_path` / `new_path`**: always specify both (even if file was not renamed)
6. **SHA values**: fetch via `glab api`, NEVER via `glab mr view`
7. **Changed lines only**: context lines in diff do NOT work for inline comments

---

## Limitations

- Inline comments can **only** be posted on lines that are **changed** (`+` or `-` in diff)
- Context lines → error `line_code can't be blank`
- Workaround: use a regular MR note instead: `glab mr note {MR_ID} --message "..."`

---

## Pre-Publish Checklist

- [ ] SHA values fetched via `glab api` (not `glab mr view`)
- [ ] Line number exactly matches a changed line in the diff
- [ ] For removed lines: only `old_line`, no `new_line`
- [ ] For added lines: only `new_line`
- [ ] File paths match diff paths (account for renames)
- [ ] PROJECT_ID is correct (427 for platina-main)

---

## Successful Comment Examples

| File | Line | Type | Note ID |
|------|------|------|---------|
| controller.ts | 130 (new) | added | 27778 |
| controller.ts | 147 (new) | added | 27779 |
| Settings.svelte | 161 (old) | removed | 27780 |
| Settings.svelte | 253 (new) | added | 27781 |
| controller.ts | 153 (old) | removed | 27782 |

MR URL: https://gitlab.sbermarketing.ru/data-projects/platina/platina-main/-/merge_requests/155
