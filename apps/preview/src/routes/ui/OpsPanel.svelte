<script lang="ts">
  import Button from "#lib/client/ui/Button.svelte";
  import Panel from "#lib/client/ui/Panel.svelte";
  import type { WorkspaceController } from "../controller.svelte.ts";

  let { workspace }: { workspace: WorkspaceController } = $props();
</script>

<Panel title="Operations">
  {#snippet actions()}
    <Button label="Example" icon="IconReset" onclick={() => workspace.resetOps()} />
    <Button
      label="Undo"
      icon="IconUndo"
      disabled={!workspace.canUndo}
      onclick={() => workspace.undo()}
    />
    <Button label="Apply" icon="IconPlay" variant="primary" onclick={() => workspace.applyOps()} />
  {/snippet}
  <textarea
    bind:value={workspace.opsText}
    spellcheck="false"
    aria-label="Batch of operations, JSON"
    rows="12"></textarea>
  <p class="hint">
    Applied with the built-in template. Undo restores the deck before the last batch.
  </p>
</Panel>

<style>
  textarea {
    box-sizing: border-box;
    width: 100%;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: 6px;
    resize: vertical;
  }
  .hint {
    margin: 4px 0 0;
    color: var(--muted);
  }
</style>
