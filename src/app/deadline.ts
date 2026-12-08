/** Keep caller cancellation and a bounded request deadline on older browsers. */
export function requestDeadline(ms: number, caller?: AbortSignal) {
  if (
    typeof AbortSignal.timeout === 'function' &&
    (!caller || typeof AbortSignal.any === 'function')
  ) {
    const timeout = AbortSignal.timeout(ms);
    return { signal: caller ? AbortSignal.any([caller, timeout]) : timeout, dispose() {} };
  }
  const controller = new AbortController();
  if (caller?.aborted) {
    controller.abort(caller.reason);
    return { signal: controller.signal, dispose() {} };
  }
  function dispose() {
    clearTimeout(timer);
    caller?.removeEventListener('abort', cancel);
  }
  function cancel() {
    dispose();
    controller.abort(caller?.reason);
  }
  const timer = setTimeout(() => {
    dispose();
    controller.abort(new DOMException('The request timed out.', 'TimeoutError'));
  }, ms);
  caller?.addEventListener('abort', cancel, { once: true });
  return { signal: controller.signal, dispose };
}
