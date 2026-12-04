<script lang="ts">
  let { size = 20 }: { size?: number } = $props();
</script>

<span class="spinner" role="progressbar" aria-label="Working" style:--size="{size}px"></span>

<style>
  .spinner {
    display: inline-block;
    width: var(--size);
    height: var(--size);
    border: 3px solid var(--border);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
