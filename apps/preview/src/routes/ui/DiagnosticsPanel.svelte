<script lang="ts">
  import Panel from "#lib/client/ui/Panel.svelte";
  import type { WorkspaceController } from "../controller.svelte.ts";
  import { groupBySeverity, SEVERITY_ORDER } from "../utils.ts";

  let { workspace }: { workspace: WorkspaceController } = $props();

  const groups = $derived(groupBySeverity(workspace.report?.diagnostics ?? []));
</script>

<Panel title="Diagnostics">
  {#snippet header()}
    Diagnostics{#if workspace.report}<span class="action">· {workspace.report.action}</span>{/if}
  {/snippet}
  {#if !workspace.report}
    <p class="muted">Nothing yet.</p>
  {:else if workspace.report.diagnostics.length === 0}
    <p class="muted">No diagnostics.</p>
  {:else}
    {#each SEVERITY_ORDER as severity (severity)}
      {#if groups[severity].length > 0}
        <h3 class={severity}>{severity} ({groups[severity].length})</h3>
        <ul>
          {#each groups[severity] as diagnostic, index (index)}
            <li>
              <button
                type="button"
                disabled={diagnostic.path === undefined}
                onclick={() => workspace.focusDiagnostic(diagnostic)}
              >
                <code class={severity}>{diagnostic.code}</code>
                <span>{diagnostic.message}</span>
                {#if diagnostic.path !== undefined}<code class="path">{diagnostic.path}</code>{/if}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/each}
  {/if}
</Panel>

<style>
  .action,
  .muted {
    color: var(--muted);
    font-weight: normal;
  }
  .action {
    margin-left: 6px;
  }
  .muted {
    margin: 0;
  }
  h3 {
    margin: 6px 0 4px;
    font-size: 12px;
    text-transform: capitalize;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  button {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;
    width: 100%;
    padding: 4px 6px;
    border: none;
    border-radius: 4px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    background: var(--surface-hover);
  }
  button:disabled {
    cursor: default;
  }
  .path {
    color: var(--muted);
  }
  .error {
    color: var(--error);
  }
  .warning {
    color: var(--warning);
  }
  .info {
    color: var(--info);
  }
</style>
