/** A child signal that aborts when `parent` aborts, and can be aborted on its own. */
export function linkAbort(parent?: AbortSignal): {
  signal: AbortSignal;
  abort: (reason?: unknown) => void;
  cleanup: () => void;
} {
  const controller = new AbortController();
  if (!parent) {
    return {
      signal: controller.signal,
      abort: (reason) => controller.abort(reason),
      cleanup: () => undefined,
    };
  }
  const onAbort = () => controller.abort(parent.reason);
  if (parent.aborted) controller.abort(parent.reason);
  else parent.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    abort: (reason) => controller.abort(reason),
    cleanup: () => parent.removeEventListener("abort", onAbort),
  };
}
