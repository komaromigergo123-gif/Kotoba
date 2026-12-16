import { useSyncExternalStore } from 'react';

/**
 * Sentence furigana preference (v0.14.12): when sentence readings are visible.
 * - `on-demand` (default): every reading is hidden; the learner shows one word's reading at a
 *   time (hover, tap or keyboard focus).
 * - `unlearned`: readings of fully learned words and of words read beside the sentence are hidden
 *   and revealable (v0.14.11); every other reading is visible.
 * - `always`: every applicable reading is visible.
 * Device-local, like Voice audio volume: localStorage only, outside settings, backups and sync,
 * so no data format changes. A missing or unreadable value means the default.
 */
export const furiganaModes = ['on-demand', 'unlearned', 'always'] as const;
export type FuriganaMode = (typeof furiganaModes)[number];
export const furiganaModeKey = 'kotoba.sentenceFurigana';
export const DEFAULT_FURIGANA_MODE: FuriganaMode = 'on-demand';
export const furiganaModeLabels: Record<FuriganaMode, string> = {
  'on-demand': 'Show on hover or tap',
  unlearned: 'Unlearned words',
  always: 'Always visible',
};

export function parseFuriganaMode(value: string | null | undefined): FuriganaMode {
  return furiganaModes.find((mode) => mode === value) ?? DEFAULT_FURIGANA_MODE;
}

const storage = () => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    // Storage can be unavailable in private browsing.
    return undefined;
  }
};

let current: FuriganaMode | undefined;
export function readFuriganaMode() {
  if (current === undefined) {
    try {
      current = parseFuriganaMode(storage()?.getItem(furiganaModeKey));
    } catch {
      current = DEFAULT_FURIGANA_MODE;
    }
  }
  return current;
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Applies at once in this tab; a storage failure keeps the choice for this page only. */
export function writeFuriganaMode(mode: FuriganaMode) {
  if (mode === readFuriganaMode()) return;
  current = mode;
  try {
    storage()?.setItem(furiganaModeKey, mode);
  } catch {
    // The choice still applies until the page closes.
  }
  notify();
}

const onStorage = (event: StorageEvent) => {
  if (event.key !== furiganaModeKey && event.key !== null) return;
  const next = parseFuriganaMode(event.newValue);
  if (next === current) return;
  current = next;
  notify();
};

/** Follows this tab's changes and, through the storage event, other tabs on this device. */
export function subscribeFuriganaMode(listener: () => void) {
  if (!listeners.size && typeof window !== 'undefined')
    window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== 'undefined')
      window.removeEventListener('storage', onStorage);
  };
}

export const useFuriganaMode = () =>
  useSyncExternalStore(subscribeFuriganaMode, readFuriganaMode, readFuriganaMode);

/** Resets the in-memory value (tests). */
export function resetFuriganaModeForTests() {
  current = undefined;
}

/**
 * The one reading shown by a tap (v0.14.12): a tap on another word switches to it, a tap on the
 * same word, outside any hidden reading, or Escape dismisses it.
 */
type Revealed = { owner: string; group: number };
let revealed: Revealed | undefined;
const revealListeners = new Set<() => void>();
const dismissOutside = (event: Event) => {
  const target = event.target as Element | null;
  if (!target?.closest?.('.sentence-ruby[data-known]')) setRevealed(undefined);
};
const dismissKey = (event: KeyboardEvent) => {
  if (event.key === 'Escape') setRevealed(undefined);
};
function setRevealed(next: Revealed | undefined) {
  if (next?.owner === revealed?.owner && next?.group === revealed?.group) return;
  const had = !!revealed;
  revealed = next;
  if (typeof document !== 'undefined' && had !== !!next) {
    const method = next ? 'addEventListener' : 'removeEventListener';
    document[method]('pointerdown', dismissOutside, true);
    document[method]('keydown', dismissKey as EventListener, true);
  }
  revealListeners.forEach((listener) => listener());
}
export const readRevealed = () => revealed;
export function toggleRevealed(owner: string, group: number) {
  setRevealed(revealed?.owner === owner && revealed.group === group ? undefined : { owner, group });
}
export function subscribeRevealed(listener: () => void) {
  revealListeners.add(listener);
  return () => void revealListeners.delete(listener);
}
