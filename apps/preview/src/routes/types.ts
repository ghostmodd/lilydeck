import type { AssetMeta, Diagnostic } from "lilydeck";

/** Diagnostics of the last user action (12-preview-app.md, "Диагностики"). */
export interface ActionReport {
  /** Short label of the action, e.g. "Open deck.pptx". */
  action: string;
  diagnostics: Diagnostic[];
  /** What diagnostic paths point into: the deck, or the applied batch and the deck it gave. */
  source: "deck" | "ops";
  /** The applied batch, to resolve `/N/...` paths to slides and elements. */
  ops?: readonly unknown[];
  /** What each operation created, by operation index. */
  created?: readonly CreatedByOp[];
}

export interface CreatedByOp {
  op: number;
  slide?: string;
  elements: string[];
}

/** An image put into the store by the user, ready to be referenced from operations. */
export interface UploadedImage {
  id: string;
  name: string;
  meta: AssetMeta;
  diagnostics: Diagnostic[];
}

/** Where a diagnostic points on screen. */
export interface Target {
  slide: string | undefined;
  element: string | undefined;
}

export type JsonTab = "slide" | "outline";

/** A long action in progress; `cancel` is present when the action can be aborted. */
export interface Busy {
  label: string;
  cancel?: () => void;
}

/** A short message outside the diagnostics list. */
export interface Notice {
  kind: "info" | "error";
  text: string;
}
