<script lang="ts">
  import Button from "#lib/client/ui/Button.svelte";
  import Panel from "#lib/client/ui/Panel.svelte";
  import Tabs from "#lib/client/ui/Tabs.svelte";
  import type { WorkspaceController } from "../controller.svelte.ts";
  import type { JsonTab } from "../types.ts";

  let { workspace }: { workspace: WorkspaceController } = $props();

  const TABS: readonly { id: JsonTab; label: string }[] = [
    { id: "slide", label: "Slide (canonical)" },
    { id: "outline", label: "Deck (outline)" },
  ];

  const text = $derived(
    workspace.jsonTab === "slide" ? workspace.slideJson : workspace.outlineJson,
  );
</script>

<Panel title="JSON">
  {#snippet actions()}
    <Button label="Copy" icon="IconCopy" onclick={() => workspace.copy(text, "JSON")} />
  {/snippet}
  <Tabs tabs={TABS} active={workspace.jsonTab} onselect={(id) => (workspace.jsonTab = id)}>
    <pre>{text}</pre>
  </Tabs>
</Panel>

<style>
  pre {
    max-height: 320px;
    margin: 0;
    overflow: auto;
    white-space: pre;
  }
</style>
