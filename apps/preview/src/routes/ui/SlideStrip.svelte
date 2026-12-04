<script lang="ts">
  import ScaledHtml from "#lib/client/ui/ScaledHtml.svelte";
  import type { WorkspaceController } from "../controller.svelte.ts";

  let { workspace }: { workspace: WorkspaceController } = $props();
</script>

<nav class="strip" aria-label="Slides">
  {#each workspace.renders as render, index (render.id)}
    <button
      type="button"
      class={["thumb", { selected: render.id === workspace.selected?.id }]}
      aria-current={render.id === workspace.selected?.id}
      onclick={() => workspace.selectSlide(render.id)}
    >
      <span class="number">{index + 1}</span>
      <span class="image">
        <ScaledHtml
          html={render.html}
          width={workspace.deck.size.w}
          height={workspace.deck.size.h}
          fit="width"
        />
      </span>
    </button>
  {:else}
    <p class="empty">No slides. Open a file or apply operations.</p>
  {/each}
</nav>

<style>
  .strip {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    overflow-y: auto;
  }
  .thumb {
    display: grid;
    grid-template-columns: 18px 1fr;
    gap: 6px;
    align-items: start;
    padding: 4px;
    border: 2px solid transparent;
    border-radius: 6px;
    background: none;
    font: inherit;
    color: var(--muted);
    cursor: pointer;
    text-align: right;
  }
  .thumb.selected {
    border-color: var(--accent);
    color: var(--text);
  }
  .image {
    display: block;
    pointer-events: none;
  }
  .empty {
    color: var(--muted);
  }
</style>
