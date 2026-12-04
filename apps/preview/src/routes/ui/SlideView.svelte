<script lang="ts">
  import ScaledHtml from "#lib/client/ui/ScaledHtml.svelte";
  import type { WorkspaceController } from "../controller.svelte.ts";

  let { workspace }: { workspace: WorkspaceController } = $props();

  const box = $derived.by(() => {
    const element = workspace.highlightedElement;
    if (!element) return undefined;
    const rotation = "rotation" in element ? element.rotation : 0;
    return { x: element.x, y: element.y, w: element.w, h: element.h, rotation };
  });

  /** Links to slides are rendered as spans; following them is the host's job (07-render.md). */
  function followSlideLink(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("[data-lilideck-link-slide]");
    const slide = link?.getAttribute("data-lilideck-link-slide");
    if (slide) workspace.selectSlide(slide);
  }
</script>

<div class="view">
  {#if workspace.selectedHtml !== undefined}
    <ScaledHtml
      html={workspace.selectedHtml}
      width={workspace.deck.size.w}
      height={workspace.deck.size.h}
      onclick={followSlideLink}
    >
      {#snippet overlay()}
        {#if box}
          <div
            class="highlight"
            style:left="{box.x}pt"
            style:top="{box.y}pt"
            style:width="{box.w}pt"
            style:height="{box.h}pt"
            style:rotate="{box.rotation}deg"
          ></div>
        {/if}
      {/snippet}
    </ScaledHtml>
  {:else}
    <p class="empty">Drop a .pptx, .lilideck or deck JSON here, or start a new deck.</p>
  {/if}
</div>

<style>
  .view {
    height: 100%;
    min-height: 0;
    padding: 16px;
    box-sizing: border-box;
  }
  .highlight {
    position: absolute;
    outline: 3px solid var(--highlight);
    outline-offset: 2px;
    pointer-events: none;
  }
  .empty {
    display: grid;
    place-items: center;
    height: 100%;
    margin: 0;
    color: var(--muted);
  }
</style>
