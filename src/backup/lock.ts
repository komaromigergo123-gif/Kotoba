/** Restores/reset and filesystem writes must never race across tabs. */
export async function withBackupLock<T>(work: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks
    ? await navigator.locks.request('kotoba-backup', work)
    : await work();
}
