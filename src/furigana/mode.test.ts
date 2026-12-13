import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// v0.14.12: the sentence furigana preference is device-local, in localStorage, outside settings,
// backups and synchronization.
type Mode = typeof import('./mode');
let store: Map<string, string>;
let failWrites = false;
let windowEvents: EventTarget;
let documentHandlers: Map<string, (event: unknown) => void>;
const load = async (): Promise<Mode> => {
  vi.resetModules();
  return import('./mode');
};
beforeEach(() => {
  store = new Map();
  failWrites = false;
  windowEvents = new EventTarget();
  documentHandlers = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failWrites) throw new DOMException('Synthetic quota', 'QuotaExceededError');
      store.set(key, value);
    },
  });
  vi.stubGlobal('window', windowEvents);
  vi.stubGlobal('document', {
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      documentHandlers.set(type, handler),
    removeEventListener: (type: string) => documentHandlers.delete(type),
  });
});
afterEach(() => vi.unstubAllGlobals());

const storageEvent = (key: string | null, newValue: string | null) =>
  Object.assign(new Event('storage'), { key, newValue });

describe('sentence furigana preference (v0.14.12)', () => {
  it('defaults to on demand for a missing or unknown value', async () => {
    const mode = await load();
    expect(mode.parseFuriganaMode(null)).toBe('on-demand');
    expect(mode.parseFuriganaMode('sometimes')).toBe('on-demand');
    expect(mode.parseFuriganaMode('unlearned')).toBe('unlearned');
    expect(mode.readFuriganaMode()).toBe('on-demand');
  });

  it('persists on the device for the next load and notifies once per change', async () => {
    const mode = await load();
    const listener = vi.fn();
    const stop = mode.subscribeFuriganaMode(listener);
    mode.writeFuriganaMode('always');
    mode.writeFuriganaMode('always');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get(mode.furiganaModeKey)).toBe('always');
    stop();
    expect((await load()).readFuriganaMode()).toBe('always');
  });

  it('follows another tab through the storage event', async () => {
    const mode = await load();
    const listener = vi.fn();
    const stop = mode.subscribeFuriganaMode(listener);
    windowEvents.dispatchEvent(storageEvent(mode.furiganaModeKey, 'unlearned'));
    windowEvents.dispatchEvent(storageEvent('kotoba.voiceVolume', '40'));
    expect(mode.readFuriganaMode()).toBe('unlearned');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('keeps the choice for the page when storage fails', async () => {
    failWrites = true;
    const mode = await load();
    mode.writeFuriganaMode('unlearned');
    expect(mode.readFuriganaMode()).toBe('unlearned');
  });
});

describe('one tapped reading at a time (v0.14.12)', () => {
  it('a tap shows a word, another switches, the same or an outside tap dismisses', async () => {
    const mode = await load();
    const fire = (type: string, event: unknown) => documentHandlers.get(type)?.(event);
    mode.toggleRevealed('a', 1);
    expect(mode.readRevealed()).toEqual({ owner: 'a', group: 1 });
    mode.toggleRevealed('b', 0);
    expect(mode.readRevealed()).toEqual({ owner: 'b', group: 0 });
    mode.toggleRevealed('b', 0);
    expect(mode.readRevealed()).toBeUndefined();
    mode.toggleRevealed('a', 2);
    // A pointer going down on another hidden reading leaves the switch to its tap.
    const word = { closest: (selector: string) => (selector.includes('data-known') ? {} : null) };
    fire('pointerdown', { target: word });
    expect(mode.readRevealed()).toEqual({ owner: 'a', group: 2 });
    fire('pointerdown', { target: { closest: () => null } });
    expect(mode.readRevealed()).toBeUndefined();
    mode.toggleRevealed('a', 2);
    fire('keydown', { key: 'Escape' });
    expect(mode.readRevealed()).toBeUndefined();
    // Nothing listens while no reading is tapped.
    expect(documentHandlers.size).toBe(0);
  });
});
