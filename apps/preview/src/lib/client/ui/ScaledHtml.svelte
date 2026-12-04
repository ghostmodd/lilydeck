<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    /** Markup to show as is, e.g. the output of renderSlide. */
    html: string;
    /** Natural size of the markup in CSS points. */
    width: number;
    height: number;
    /** `contain` fits both sides into the box, `width` fits the width only. */
    fit?: "contain" | "width";
    /** Layer above the markup, in the same point coordinates. */
    overlay?: Snippet;
    onclick?: (event: MouseEvent) => void;
  };

  let { html, width, height, fit = "contain", overlay, onclick }: Props = $props();

  const PX_PER_PT = 4 / 3;
  let boxWidth = $state(0);
  let boxHeight = $state(0);

  const natural = $derived({ w: width * PX_PER_PT, h: height * PX_PER_PT });
  const scale = $derived(
    fit === "width"
      ? boxWidth / natural.w
      : Math.min(boxWidth / natural.w, boxHeight / natural.h) || 0,
  );
</script>

<div
  class={["box", { contain: fit === "contain" }]}
  bind:clientWidth={boxWidth}
  bind:clientHeight={boxHeight}
>
  <!-- The click handler only routes clicks on links inside the render; keys are handled by the host. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="frame"
    style:width="{natural.w * scale}px"
    style:height="{natural.h * scale}px"
    {onclick}
  >
    <div class="content" style:width="{width}pt" style:height="{height}pt" style:scale>
      <!-- renderSlide output is inserted as is: the render is the trust boundary (12-preview-app.md). -->
      {@html html}
      {#if overlay}{@render overlay()}{/if}
    </div>
  </div>
</div>

<style>
  .box {
    width: 100%;
  }
  .box.contain {
    height: 100%;
    display: grid;
    place-items: center;
  }
  .frame {
    overflow: hidden;
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.2);
  }
  .content {
    position: relative;
    transform-origin: 0 0;
  }
</style>
