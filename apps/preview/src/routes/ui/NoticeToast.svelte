<script lang="ts">
  import Icon from "#lib/client/ui/Icon.svelte";
  import type { Notice } from "../types.ts";

  let { notice, ondismiss }: { notice: Notice; ondismiss: () => void } = $props();
</script>

<div class={["toast", { error: notice.kind === "error" }]} role="status">
  <span>{notice.text}</span>
  <button type="button" aria-label="Dismiss" onclick={ondismiss}><Icon name="IconClose" /></button>
</div>

<style>
  /* Tooltip layer: 900–999. */
  .toast {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 900;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: 420px;
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--text);
    color: var(--surface);
  }
  .toast.error {
    background: var(--error);
  }
  button {
    display: inline-flex;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    cursor: pointer;
  }
</style>
