import { useSyncExternalStore } from 'react';

/**
 * Voice audio volume (v0.14.8): one device-local preference from 0 to 100 percent for word and
 * sentence pronunciation. It lives in localStorage only, outside settings, backups and sync, so
 * each device keeps its own level. A missing or unreadable value means 100, the earlier behavior.
 */
export const volumeKey = 'kotoba.voiceVolume';
export const DEFAULT_VOLUME = 100;

export function parseVolume(value: string | null | undefined) {
  if (value == null || !/^\d{1,3}$/.test(value.trim())) return DEFAULT_VOLUME;
  const percent = Number(value);
  return percent <= 100 ? percent : DEFAULT_VOLUME;
}

const storage = () => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    // Storage can be unavailable in private browsing.
    return undefined;
  }
};

let current: number | undefined;
export function readVolume() {
  if (current === undefined) {
    try {
      current = parseVolume(storage()?.getItem(volumeKey));
    } catch {
      current = DEFAULT_VOLUME;
    }
  }
  return current;
}

const listeners = new Set<(percent: number) => void>();
const notify = () => listeners.forEach((listener) => listener(readVolume()));

/** Applies at once in this tab; a storage failure keeps the level for this page only. */
export function writeVolume(percent: number) {
  const next = Math.round(Math.min(100, Math.max(0, percent)));
  if (!Number.isFinite(next) || next === readVolume()) return;
  current = next;
  try {
    storage()?.setItem(volumeKey, String(next));
  } catch {
    // The chosen level still applies until the page closes.
  }
  notify();
}

const onStorage = (event: StorageEvent) => {
  if (event.key !== volumeKey && event.key !== null) return;
  const next = parseVolume(event.newValue);
  if (next === current) return;
  current = next;
  notify();
};

/** Follows this tab's changes and, through the storage event, other tabs on this device. */
export function subscribeVolume(listener: (percent: number) => void) {
  if (!listeners.size && typeof window !== 'undefined')
    window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== 'undefined')
      window.removeEventListener('storage', onStorage);
  };
}

export const useVoiceVolume = () => useSyncExternalStore(subscribeVolume, readVolume, readVolume);
