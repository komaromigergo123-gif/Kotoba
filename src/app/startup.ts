/** Local, bounded Performance API diagnostics. No content, identities or telemetry. */
const recorded = new Set<string>();
export function timed<T>(name: string, work: () => T): T {
  const start = performance.now();
  const finish = () => {
    if (recorded.has(name)) return;
    recorded.add(name);
    performance.measure(`kotoba:${name}`, { start, end: performance.now() });
  };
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
  if (recorded.has('local-ready')) return;
  recorded.add('local-ready');
  performance.measure('kotoba:local-ready', { start: 0, end: performance.now() });
}
