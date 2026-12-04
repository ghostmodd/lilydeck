<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import type { IconId } from "./icons.ts";

  type Props = Omit<HTMLButtonAttributes, "children"> & {
    label: string;
    icon?: IconId;
    variant?: "plain" | "primary";
    /** Content of the button; the label by default. */
    children?: Snippet;
  };

  let { label, icon, variant = "plain", children, type = "button", ...rest }: Props = $props();
</script>

<button {...rest} {type} class={["button", variant]}>
  {#if icon}<Icon name={icon} />{/if}
  {#if children}{@render children()}{:else}<span>{label}</span>{/if}
</button>

<style>
  .button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    cursor: pointer;
    white-space: nowrap;
  }
  .button:hover:not(:disabled) {
    background: var(--surface-hover);
  }
  .button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  .primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }
</style>
