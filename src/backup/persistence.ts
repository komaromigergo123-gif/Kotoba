import { useEffect, useState } from 'react';

/** The device remembers that it asked, so the browser is never asked repeatedly (v0.16.6). */
const REQUESTED = 'kotoba-persistent-storage-requested';

/**
 * Asks the browser once per device to keep Kotoba's storage when space runs low, as soon as the
 * library holds words (v0.16.6). Most browsers decide without a prompt; a refusal is respected
 * and never repeated. Nothing is ever cleared here.
 */
export async function requestPersistentStorage(storage = navigator.storage, local = localStorage) {
  if (!storage?.persist || !storage.persisted) return undefined;
  if (await storage.persisted()) return true;
  try {
    if (local.getItem(REQUESTED)) return false;
    local.setItem(REQUESTED, new Date().toISOString());
  } catch {
    return false; // Without a place to remember the request, it is not made at all.
  }
  return storage.persist();
}

export function usePersistentStorageRequest(ready: boolean, hasWords: boolean) {
  useEffect(() => {
    if (ready && hasWords) void requestPersistentStorage().catch(() => undefined);
  }, [ready, hasWords]);
}

/** Whether the browser keeps Kotoba's storage: true, false, or null when it cannot say. */
export function usePersistedStorage() {
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    void navigator.storage
      ?.persisted?.()
      .then((value) => current && setPersisted(value))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  return persisted;
}
