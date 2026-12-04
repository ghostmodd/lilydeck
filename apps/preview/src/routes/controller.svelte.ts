import { goto } from "$app/navigation";
import { page } from "$app/state";
import {
  createDeck,
  createMemoryAssetStore,
  normalize,
  outline,
  validate,
  type AssetMeta,
  type AssetStore,
  type Deck,
  type Diagnostic,
  type Result,
} from "lilideck";
import { packBundle } from "lilideck/bundle";
import { exportPptx } from "lilideck/export";
import { renderSlide } from "lilideck/render";
import { apply, defaultTemplate, type Op } from "lilideck/semantic";
import { AssetUrls } from "#lib/client/asset_urls.ts";
import { baseName, copyText, readFile, saveFile } from "#lib/client/files.ts";
import { SlideRenders } from "#lib/client/slide_renders.ts";
import { OpenWorker } from "#lib/client/worker/client.ts";
import type { OpenSuccess } from "#lib/client/worker/protocol.ts";
import { restoreAssets } from "./assets.ts";
import { DEFAULT_FILE_NAME, EXAMPLE_OPS, MIME, NOTICE_TIMEOUT } from "./constants.ts";
import type { ActionReport, Busy, JsonTab, Notice, UploadedImage } from "./types.ts";
import { resolveTarget, slideFromHash, toJson } from "./utils.ts";

/**
 * State and logic of the workspace (12-preview-app.md). The deck and its asset store
 * live in the tab's memory only. Components read the fields and call the methods; they
 * hold no logic of their own.
 */
export class WorkspaceController {
  deck = $state.raw<Deck>(createDeck());
  fileName = $state(DEFAULT_FILE_NAME);
  report = $state.raw<ActionReport | undefined>();
  notice = $state.raw<Notice | undefined>();
  busy = $state.raw<Busy | undefined>();
  opsText = $state(EXAMPLE_OPS);
  images = $state.raw<UploadedImage[]>([]);
  jsonTab = $state<JsonTab>("slide");
  highlighted = $state<string | undefined>();

  #previous = $state.raw<Deck | undefined>();
  #store: AssetStore = createMemoryAssetStore();
  readonly #urls = new AssetUrls();
  readonly #worker = new OpenWorker();
  readonly #renders = new SlideRenders(
    (deck, slideId, assetUrl) => renderSlide(deck, slideId, { assetUrl }),
    (id) => this.#urls.get(id),
  );
  #abort: AbortController | undefined;
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;

  /** The selected slide is the one in the URL hash, else the first one. */
  readonly selected = $derived(slideFromHash(page.url.hash, this.deck));

  /**
   * Render of every slide; only new or changed slides are rendered again. Asset URLs are
   * read reactively, so images appear once ready.
   */
  readonly renders = $derived(this.#renders.of(this.deck));

  readonly selectedHtml = $derived(
    this.renders.find((render) => render.id === this.selected?.id)?.html,
  );

  readonly slideJson = $derived(this.selected ? toJson(this.selected) : "");
  readonly outlineJson = $derived(toJson(outline(this.deck)));
  readonly canUndo = $derived(this.#previous !== undefined);

  /** Element of the selected slide to outline on the view. */
  readonly highlightedElement = $derived(
    this.selected?.elements.find((element) => element.id === this.highlighted),
  );

  // ---- open and create -------------------------------------------------------------

  async openFile(file: File): Promise<void> {
    this.#abort?.abort();
    const abort = new AbortController();
    this.#abort = abort;
    this.busy = { label: `Opening ${file.name}…`, cancel: () => abort.abort() };
    try {
      const outcome = await this.#worker.open(await readFile(file), abort.signal);
      if (outcome.status === "cancelled") {
        this.#notify("info", "Opening cancelled.");
      } else if (outcome.status === "crashed") {
        this.#notify("error", outcome.error);
      } else if (!outcome.response.ok) {
        this.#report(`Open ${file.name}`, outcome.response.diagnostics);
        if (outcome.response.error) this.#notify("error", outcome.response.error);
      } else {
        await this.#adopt(file.name, outcome.response);
      }
    } finally {
      if (this.#abort === abort) {
        this.#abort = undefined;
        this.busy = undefined;
      }
    }
  }

  cancelOpen(): void {
    this.#abort?.abort();
  }

  newDeck(): void {
    this.#replace(createDeck(), createMemoryAssetStore(), DEFAULT_FILE_NAME);
    this.#report("New deck", []);
  }

  /**
   * Takes a deck from the worker. It crossed a realm boundary, so it is validated again
   * and its asset bytes must match the manifest; otherwise the open is rejected and the
   * current deck stays.
   */
  async #adopt(name: string, response: OpenSuccess): Promise<void> {
    const action = `Open ${name}`;
    const checked = validate(response.deck);
    if (!checked.ok) {
      this.#report(action, [...response.diagnostics, ...checked.diagnostics]);
      return;
    }
    const restored = await restoreAssets(response.kind, checked.value.assets, response.assets);
    if (!restored.ok) {
      this.#report(action, [...response.diagnostics, ...restored.diagnostics]);
      this.#notify("error", `${name} was not opened: its assets do not match the deck.`);
      return;
    }
    this.#replace(checked.value, restored.value, baseName(name));
    this.#report(action, [...response.diagnostics, ...restored.diagnostics]);
  }

  #replace(deck: Deck, store: AssetStore, fileName: string): void {
    this.#urls.revokeAll();
    this.#store = store;
    this.deck = deck;
    this.fileName = fileName;
    this.images = [];
    this.highlighted = undefined;
    this.#previous = undefined;
    void this.#urls.ensure(store, deck.assets);
    this.selectSlide(deck.slides[0]?.id);
  }

  // ---- selection ---------------------------------------------------------------------

  selectSlide(id: string | undefined): void {
    if (id !== this.selected?.id) this.highlighted = undefined;
    const hash = id === undefined ? "" : `#${encodeURIComponent(id)}`;
    if (page.url.hash === hash) return;
    void goto(`${page.url.pathname}${page.url.search}${hash}`, { replace: true, reset: false });
  }

  /** Selects the slide a diagnostic points to and outlines its element. */
  focusDiagnostic(diagnostic: Diagnostic): void {
    if (!this.report) return;
    const target = resolveTarget(diagnostic, this.report, this.deck);
    if (target.slide === undefined) return;
    this.selectSlide(target.slide);
    this.highlighted = target.element;
  }

  // ---- operations --------------------------------------------------------------------

  applyOps(): void {
    let ops: unknown;
    try {
      ops = JSON.parse(this.opsText);
    } catch (error) {
      this.#notify("error", `The batch is not valid JSON: ${errorText(error)}`);
      return;
    }
    if (!Array.isArray(ops)) {
      this.#notify("error", "The batch must be a JSON array of operations.");
      return;
    }
    // `apply` checks every operation itself; the array is passed as it came.
    const result = apply(this.deck, ops as Op[], {
      template: defaultTemplate,
      assets: this.#uploadedAssets(),
    });
    const report: ActionReport = {
      action: "Apply operations",
      diagnostics: result.diagnostics,
      source: "ops",
      ops,
    };
    if (!result.ok) {
      this.report = report;
      return;
    }
    this.#previous = this.deck;
    this.deck = result.value.deck;
    this.report = { ...report, created: result.value.created };
    void this.#urls.ensure(this.#store, this.deck.assets);
    const firstCreated = result.value.created.find((c) => c.slide !== undefined)?.slide;
    if (firstCreated !== undefined) this.selectSlide(firstCreated);
  }

  undo(): void {
    if (!this.#previous) return;
    this.deck = this.#previous;
    this.#previous = undefined;
    this.highlighted = undefined;
    this.#report("Undo last batch", []);
  }

  resetOps(): void {
    this.opsText = EXAMPLE_OPS;
  }

  #uploadedAssets(): Record<string, AssetMeta> {
    return Object.fromEntries(this.images.map((image) => [image.id, image.meta]));
  }

  // ---- images ------------------------------------------------------------------------

  async uploadImage(file: File): Promise<void> {
    const store = this.#store;
    const result = await store.put(await readFile(file));
    this.#report(`Upload ${file.name}`, result.diagnostics);
    if (!result.ok || store !== this.#store) return;
    const { id, meta } = result.value;
    const image: UploadedImage = { id, name: file.name, meta, diagnostics: result.diagnostics };
    this.images = [...this.images.filter((i) => i.id !== id), image];
    void this.#urls.ensure(store, { [id]: meta });
  }

  imageUrl(id: string): string | undefined {
    return this.#urls.get(id);
  }

  // ---- downloads and clipboard -------------------------------------------------------

  async downloadPptx(): Promise<void> {
    await this.#download("Export pptx", `${this.fileName}.pptx`, MIME.pptx, () =>
      exportPptx(this.deck, this.#store, { title: this.fileName }),
    );
  }

  async downloadBundle(): Promise<void> {
    await this.#download("Save .lilideck", `${this.fileName}.lilideck`, MIME.bundle, () =>
      packBundle(this.deck, this.#store),
    );
  }

  downloadJson(): void {
    saveFile(toJson(normalize(this.deck)), `${this.fileName}.json`, MIME.json);
  }

  async copy(text: string, what: string): Promise<void> {
    const copied = await copyText(text);
    this.#notify(
      copied ? "info" : "error",
      copied ? `${what} copied.` : "Clipboard is not available.",
    );
  }

  async #download(
    action: string,
    name: string,
    type: string,
    produce: () => Promise<Result<Uint8Array>>,
  ): Promise<void> {
    this.busy = { label: `${action}…` };
    try {
      const result = await produce();
      this.#report(action, result.diagnostics);
      if (result.ok) saveFile(result.value, name, type);
    } finally {
      this.busy = undefined;
    }
  }

  // ---- lifecycle and messages --------------------------------------------------------

  destroy(): void {
    this.#abort?.abort();
    this.#worker.dispose();
    this.#urls.revokeAll();
    clearTimeout(this.#noticeTimer);
  }

  dismissNotice(): void {
    this.notice = undefined;
  }

  #report(action: string, diagnostics: Diagnostic[]): void {
    this.report = { action, diagnostics, source: "deck" };
  }

  #notify(kind: Notice["kind"], text: string): void {
    this.notice = { kind, text };
    clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => (this.notice = undefined), NOTICE_TIMEOUT);
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
