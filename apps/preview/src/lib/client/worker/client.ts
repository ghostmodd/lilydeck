import { isWorkerResponse, type WorkerRequest, type WorkerResponse } from "./protocol.ts";

export type OpenOutcome =
  | { status: "done"; response: WorkerResponse }
  | { status: "cancelled" }
  | { status: "crashed"; error: string };

type Settle = (outcome: OpenOutcome) => void;

/**
 * Page side of the open-file worker. One worker serves all requests; each request is
 * matched to its response by id. Aborting the signal terminates the worker: an import
 * busy in synchronous parsing never looks at a signal, so only `terminate` stops it at
 * once (08-security.md, "Рекомендации хосту"). Other requests in flight end as crashed.
 * A worker that was terminated or crashed is created again on the next request.
 */
export class OpenWorker {
  #worker: Worker | undefined;
  #next = 1;
  readonly #pending = new Map<number, Settle>();

  /** Starts the worker right away: its script is fetched with the page, not on first use. */
  constructor() {
    this.#ensure();
  }

  open(bytes: Uint8Array, signal: AbortSignal): Promise<OpenOutcome> {
    if (signal.aborted) return Promise.resolve({ status: "cancelled" });
    const worker = this.#ensure();
    const id = this.#next++;
    return new Promise<OpenOutcome>((resolve) => {
      const onAbort = (): void => {
        settle({ status: "cancelled" });
        this.#stop("The worker was stopped to cancel another file.");
      };
      const settle: Settle = (outcome) => {
        if (!this.#pending.delete(id)) return;
        signal.removeEventListener("abort", onAbort);
        resolve(outcome);
      };
      this.#pending.set(id, settle);
      signal.addEventListener("abort", onAbort, { once: true });
      const request: WorkerRequest = { type: "open", id, bytes };
      worker.postMessage(request, [bytes.buffer]);
    });
  }

  dispose(): void {
    this.#stop("The worker was stopped.");
  }

  #ensure(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(new URL("./open.worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", (event: MessageEvent<unknown>) => {
      const response = event.data;
      if (!isWorkerResponse(response)) {
        this.#crash("The worker sent a malformed message.");
        return;
      }
      this.#pending.get(response.id)?.({ status: "done", response });
    });
    worker.addEventListener("error", (event) => {
      this.#stop(event.message || "The worker failed.");
    });
    worker.addEventListener("messageerror", () =>
      this.#crash("A worker message failed to arrive."),
    );
    this.#worker = worker;
    return worker;
  }

  /** Terminates the worker and settles every request still waiting for it. */
  #stop(error: string): void {
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#crash(error);
  }

  #crash(error: string): void {
    for (const settle of [...this.#pending.values()]) settle({ status: "crashed", error });
  }
}
