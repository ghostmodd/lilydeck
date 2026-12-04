<script lang="ts">
  import type { Snippet } from "svelte";

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}

<style>
  :global(:root) {
    --bg: #f3f4f6;
    --surface: #ffffff;
    --surface-hover: #eef0f3;
    --border: #d6d9de;
    --text: #1c1f24;
    --muted: #646b75;
    --accent: #2f6fde;
    --accent-hover: #255bb8;
    --on-accent: #ffffff;
    --error: #c62828;
    --warning: #b26a00;
    --info: #2f6fde;
    --highlight: #ff3d7f;
    color-scheme: light;
  }
  :global(html, body) {
    height: 100%;
    margin: 0;
  }
  :global(body) {
    background: var(--bg);
    color: var(--text);
    font:
      13px/1.4 system-ui,
      -apple-system,
      "Segoe UI",
      sans-serif;
  }
  :global(code, pre, textarea) {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 12px;
  }
</style>
