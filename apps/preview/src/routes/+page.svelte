<script lang="ts">
  import { onDestroy } from "svelte";
  import { WorkspaceController } from "./controller.svelte.ts";
  import BusyDialog from "./ui/BusyDialog.svelte";
  import DiagnosticsPanel from "./ui/DiagnosticsPanel.svelte";
  import ImagesPanel from "./ui/ImagesPanel.svelte";
  import JsonPanel from "./ui/JsonPanel.svelte";
  import NoticeToast from "./ui/NoticeToast.svelte";
  import OpsPanel from "./ui/OpsPanel.svelte";
  import SlideStrip from "./ui/SlideStrip.svelte";
  import SlideView from "./ui/SlideView.svelte";
  import Toolbar from "./ui/Toolbar.svelte";

  const workspace = new WorkspaceController();
  onDestroy(() => workspace.destroy());

  let dragging = $state(false);

  function dropped(event: DragEvent): void {
    event.preventDefault();
    dragging = false;
    const file = event.dataTransfer?.files[0];
    if (file) void workspace.openFile(file);
  }

  function dragover(event: DragEvent): void {
    event.preventDefault();
    dragging = true;
  }
</script>

<div
  class={["workspace", { dragging }]}
  role="application"
  aria-label="Deck workspace; drop a file to open it"
  ondragover={dragover}
  ondragleave={() => (dragging = false)}
  ondrop={dropped}
>
  <Toolbar {workspace} />
  <SlideStrip {workspace} />
  <main>
    <SlideView {workspace} />
  </main>
  <aside>
    <DiagnosticsPanel {workspace} />
    <OpsPanel {workspace} />
    <ImagesPanel {workspace} />
    <JsonPanel {workspace} />
  </aside>
</div>

{#if workspace.busy}
  <BusyDialog busy={workspace.busy} />
{/if}
{#if workspace.notice}
  <NoticeToast notice={workspace.notice} ondismiss={() => workspace.dismissNotice()} />
{/if}

<style>
  .workspace {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr) 380px;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100vh;
  }
  .workspace > :global(:first-child) {
    grid-column: 1 / -1;
  }
  .workspace.dragging {
    outline: 3px dashed var(--accent);
    outline-offset: -3px;
  }
  main {
    min-width: 0;
    min-height: 0;
  }
  aside {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    overflow-y: auto;
    border-left: 1px solid var(--border);
  }
</style>
