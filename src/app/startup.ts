/** Local, bounded Performance API diagnostics. No content, identities or telemetry. */
const recorded = new Set<string>();
function clock() {
  try {
    return performance.now();
  } catch {
    return undefined;
  }
}
function measureOnce(name: string, start: number | undefined) {
  if (recorded.has(name)) return;
  recorded.add(name);
  // Diagnostics must never reject successful storage work or mask its error.
  try {
    if (start !== undefined)
      performance.measure(`kotoba:${name}`, { start, end: performance.now() });
  } catch {
    // Timing support is optional; local practice and synchronization are not.
  }
}
export function timed<T>(name: string, work: () => T): T {
  const start = clock();
  const finish = () => measureOnce(name, start);
  try {
    const result = work();
    if (
      result &&
      typeof result === 'object' &&
      'then' in result &&
      typeof result.then === 'function'
    )
      return Promise.resolve(result).finally(finish) as T;
    finish();
    return result;
  } catch (error) {
    finish();
    throw error;
  }
}

export function markLocalReady() {
  measureOnce('local-ready', 0);
}
