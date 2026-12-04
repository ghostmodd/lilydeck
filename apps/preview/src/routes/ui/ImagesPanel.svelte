<script lang="ts">
  import { formatBytes } from "#lib/client/files.ts";
  import Button from "#lib/client/ui/Button.svelte";
  import FilePicker from "#lib/client/ui/FilePicker.svelte";
  import Panel from "#lib/client/ui/Panel.svelte";
  import { IMAGE_FILE_ACCEPT } from "../constants.ts";
  import type { WorkspaceController } from "../controller.svelte.ts";

  let { workspace }: { workspace: WorkspaceController } = $props();
</script>

<Panel title="Images">
  {#snippet actions()}
    <FilePicker
      label="Upload…"
      icon="IconUpload"
      accept={IMAGE_FILE_ACCEPT}
      onpick={(file) => workspace.uploadImage(file)}
    />
  {/snippet}
  {#each workspace.images as image (image.id)}
    {@const url = workspace.imageUrl(image.id)}
    <div class="image">
      {#if url}<img src={url} alt={image.name} />{:else}<span class="placeholder"></span>{/if}
      <div class="meta">
        <code>{image.id}</code>
        <span>
          {image.meta.type}, {image.meta.width}×{image.meta.height}, {formatBytes(image.meta.bytes)}
        </span>
        {#each image.diagnostics as d, index (index)}<span class="diagnostic">{d.code}</span>{/each}
      </div>
      <Button
        label="Copy id"
        icon="IconCopy"
        onclick={() => workspace.copy(image.id, "Asset id")}
      />
    </div>
  {:else}
    <p class="muted">Upload a PNG, JPEG or GIF to reference it from operations.</p>
  {/each}
</Panel>

<style>
  .image {
    display: grid;
    grid-template-columns: 48px 1fr auto;
    gap: 8px;
    align-items: center;
    padding: 4px 0;
  }
  img,
  .placeholder {
    width: 48px;
    height: 36px;
    object-fit: contain;
    image-orientation: none;
    background: var(--surface-hover);
  }
  .meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  code {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .diagnostic,
  .muted {
    color: var(--muted);
  }
  .muted {
    margin: 0;
  }
</style>
