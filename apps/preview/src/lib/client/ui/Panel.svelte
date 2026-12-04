<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    title: string;
    /** Heading content; the title by default. */
    header?: Snippet;
    /** Controls on the right of the heading. */
    actions?: Snippet;
    children: Snippet;
  };

  let { title, header, actions, children }: Props = $props();
</script>

<section class="panel" aria-label={title}>
  <header>
    <h2>
      {#if header}{@render header()}{:else}{title}{/if}
    </h2>
    {#if actions}<div class="actions">{@render actions()}</div>{/if}
  </header>
  <div class="body">{@render children()}</div>
</section>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
  }
  h2 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
  }
  .actions {
    display: flex;
    gap: 6px;
  }
  .body {
    min-height: 0;
    overflow: auto;
    padding: 8px 10px;
  }
</style>
