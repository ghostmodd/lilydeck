<script lang="ts">
  import Button from "#lib/client/ui/Button.svelte";
  import Dialog from "#lib/client/ui/Dialog.svelte";
  import Spinner from "#lib/client/ui/Spinner.svelte";
  import type { Busy } from "../types.ts";

  let { busy }: { busy: Busy } = $props();
</script>

<Dialog title="Working">
  <div class="row">
    <Spinner />
    <span>{busy.label}</span>
  </div>
  {#snippet actions()}
    {#if busy.cancel}
      <Button label="Cancel" icon="IconClose" onclick={busy.cancel} />
    {/if}
  {/snippet}
</Dialog>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
  }
</style>
