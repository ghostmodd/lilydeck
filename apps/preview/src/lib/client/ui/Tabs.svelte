<script lang="ts" generics="T extends string">
  import type { Snippet } from "svelte";

  type Props = {
    tabs: readonly { id: T; label: string }[];
    active: T;
    onselect: (id: T) => void;
    /** Label of a tab; its text by default. */
    tab?: Snippet<[{ id: T; label: string }]>;
    /** Content of the active tab. */
    children: Snippet;
  };

  let { tabs, active, onselect, tab, children }: Props = $props();
</script>

<div class="tabs">
  <div class="list" role="tablist">
    {#each tabs as item (item.id)}
      <button
        type="button"
        role="tab"
        aria-selected={item.id === active}
        class={{ active: item.id === active }}
        onclick={() => onselect(item.id)}
      >
        {#if tab}{@render tab(item)}{:else}{item.label}{/if}
      </button>
    {/each}
  </div>
  <div class="content" role="tabpanel">{@render children()}</div>
</div>

<style>
  .tabs {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
  }
  .list {
    display: flex;
    gap: 4px;
  }
  button {
    padding: 3px 10px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: var(--muted);
    font: inherit;
    cursor: pointer;
  }
  button.active {
    border-color: var(--border);
    background: var(--surface-hover);
    color: var(--text);
  }
  .content {
    min-height: 0;
  }
</style>
