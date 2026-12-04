<script lang="ts">
  import Button from "#lib/client/ui/Button.svelte";
  import FilePicker from "#lib/client/ui/FilePicker.svelte";
  import { DECK_FILE_ACCEPT } from "../constants.ts";
  import type { WorkspaceController } from "../controller.svelte.ts";

  let { workspace }: { workspace: WorkspaceController } = $props();
</script>

<header class="toolbar">
  <strong class="brand">lilideck preview</strong>
  <span class="name" title="Current deck">{workspace.fileName}</span>
  <div class="group">
    <FilePicker
      label="Open…"
      icon="IconOpen"
      variant="primary"
      accept={DECK_FILE_ACCEPT}
      onpick={(file) => workspace.openFile(file)}
    />
    <Button label="New deck" icon="IconNew" onclick={() => workspace.newDeck()} />
  </div>
  <div class="group">
    <Button label="pptx" icon="IconDownload" onclick={() => workspace.downloadPptx()} />
    <Button label=".lilideck" icon="IconDownload" onclick={() => workspace.downloadBundle()} />
    <Button label="deck.json" icon="IconDownload" onclick={() => workspace.downloadJson()} />
  </div>
</header>

<style>
  .toolbar {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }
  .brand {
    font-size: 14px;
  }
  .name {
    flex: 1;
    overflow: hidden;
    color: var(--muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .group {
    display: flex;
    gap: 6px;
  }
</style>
