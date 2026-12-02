import { useSyncExternalStore } from 'react';

const updates = window.kotobaUpdates;
const subscribe = updates?.subscribe ?? (() => () => {});
const getStatus = updates?.getStatus ?? (() => 'unavailable' as const);

export function useAppUpdateStatus() {
  return useSyncExternalStore(subscribe, getStatus);
}
