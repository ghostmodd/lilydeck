<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IconId } from "./icons.ts";

  type Props = {
    label: string;
    accept: string;
    onpick: (file: File) => void;
    icon?: IconId;
    variant?: "plain" | "primary";
    /** Content of the control; the label by default. */
    children?: Snippet;
  };

  let { label, accept, onpick, icon, variant = "plain", children }: Props = $props();

  function changed(event: Event & { currentTarget: HTMLInputElement }): void {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) onpick(file);
  }
</script>

<label class={["picker", variant]}>
  {#if icon}<Icon name={icon} />{/if}
  {#if children}{@render children()}{:else}<span>{label}</span>{/if}
  <input type="file" {accept} onchange={changed} />
</label>

<style>
  .picker {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    white-space: nowrap;
  }
  .picker:hover {
    background: var(--surface-hover);
  }
  .picker:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  .primary:hover {
    background: var(--accent-hover);
  }
  /* Visually hidden but focusable, so the picker works from the keyboard. */
  input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
</style>
