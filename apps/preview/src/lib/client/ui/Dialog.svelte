<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    title: string;
    /** Heading content; the title by default. */
    header?: Snippet;
    /** Buttons under the content. */
    actions?: Snippet;
    children: Snippet;
  };

  let { title, header, actions, children }: Props = $props();
</script>

<div class="backdrop">
  <div class="dialog" role="dialog" aria-modal="true" aria-label={title}>
    <h2>
      {#if header}{@render header()}{:else}{title}{/if}
    </h2>
    <div class="body">{@render children()}</div>
    {#if actions}<div class="actions">{@render actions()}</div>{/if}
  </div>
</div>

<style>
  /* Modal layer: 100–200. */
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.35);
  }
  .dialog {
    z-index: 101;
    min-width: 280px;
    max-width: 90vw;
    padding: 16px 20px;
    border-radius: 10px;
    background: var(--surface);
    box-shadow: 0 10px 40px rgb(0 0 0 / 0.25);
  }
  h2 {
    margin: 0 0 12px;
    font-size: 15px;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
</style>
