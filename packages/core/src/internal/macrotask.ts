/**
 * Yields to the event loop so that timers and messages queued meanwhile run, in particular
 * an `AbortController.abort()` (08-security, "Рекомендации хосту"). A microtask is not
 * enough: it runs before any of them. `MessageChannel` avoids the 4 ms clamp browsers
 * apply to nested `setTimeout`; the timer is the fallback where there is no channel.
 */
export function yieldToMacrotask(): Promise<void> {
  if (typeof MessageChannel === "undefined") {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(undefined);
  });
}
