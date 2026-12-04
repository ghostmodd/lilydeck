import type { AssetMeta, AssetStore } from "lilideck";
import { SvelteMap } from "svelte/reactivity";

/**
 * Object URLs for asset bytes of the store (12-preview-app.md, "Показ рендера"). The blob
 * type comes from the manifest, never from the bytes or a file name. All URLs are revoked
 * together when the deck and its store are replaced.
 */
export class AssetUrls {
  readonly #urls = new SvelteMap<string, string>();
  #generation = 0;

  /** URL of an asset, or `undefined` while it is not ready or the store lacks the bytes. */
  get(id: string): string | undefined {
    return this.#urls.get(id);
  }

  /** Creates URLs for the listed assets that do not have one yet. */
  async ensure(store: AssetStore, assets: Record<string, AssetMeta>): Promise<void> {
    const generation = this.#generation;
    for (const [id, meta] of Object.entries(assets)) {
      if (this.#urls.has(id)) continue;
      const bytes = await store.get(id);
      if (!bytes || generation !== this.#generation || this.#urls.has(id)) continue;
      const blob = new Blob([bytes.slice()], { type: meta.type });
      this.#urls.set(id, URL.createObjectURL(blob));
    }
  }

  revokeAll(): void {
    this.#generation++;
    for (const url of this.#urls.values()) URL.revokeObjectURL(url);
    this.#urls.clear();
  }
}
