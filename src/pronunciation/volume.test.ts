import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// v0.14.8: the voice audio volume is one device-local preference in localStorage, outside
// settings, backups and synchronization.
type Volume = typeof import('./volume');
let store: Map<string, string>;
let failWrites = false;
let windowEvents: EventTarget;
const load = async (): Promise<Volume> => {
  vi.resetModules();
  return import('./volume');
};
beforeEach(() => {
  store = new Map();
  failWrites = false;
  windowEvents = new EventTarget();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failWrites) throw new DOMException('Synthetic quota', 'QuotaExceededError');
      store.set(key, value);
    },
  });
  vi.stubGlobal('window', windowEvents);
});
afterEach(() => vi.unstubAllGlobals());

it('defaults to 100% when nothing or an invalid value is stored', async () => {
  const { readVolume, parseVolume, volumeKey } = await load();
  expect(readVolume()).toBe(100);
  for (const value of [null, '', 'abc', '-5', '101', '1e2', '50.5', '1000'])
    expect(parseVolume(value)).toBe(100);
  expect(parseVolume('0')).toBe(0);
  expect(parseVolume('35')).toBe(35);
  store.set(volumeKey, 'loud');
  expect((await load()).readVolume()).toBe(100);
});

it('persists a chosen level for the next page load and notifies listeners once', async () => {
  const { writeVolume, readVolume, subscribeVolume, volumeKey } = await load();
  const listener = vi.fn();
  const stop = subscribeVolume(listener);
  writeVolume(40);
  writeVolume(40);
  expect(readVolume()).toBe(40);
  expect(store.get(volumeKey)).toBe('40');
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledWith(40);
  writeVolume(0);
  expect(store.get(volumeKey)).toBe('0');
  writeVolume(140);
  expect(readVolume()).toBe(100);
  writeVolume(Number.NaN);
  expect(readVolume()).toBe(100);
  stop();
  // A reload reads the stored level.
  store.set(volumeKey, '25');
  expect((await load()).readVolume()).toBe(25);
});

it('follows another tab through the storage event and keeps the level when storage fails', async () => {
  const { writeVolume, readVolume, subscribeVolume, volumeKey } = await load();
  const listener = vi.fn();
  const stop = subscribeVolume(listener);
  const storage = (key: string | null, newValue: string | null) =>
    windowEvents.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
  storage('kotoba.other', '10');
  expect(listener).not.toHaveBeenCalled();
  storage(volumeKey, '15');
  expect(readVolume()).toBe(15);
  expect(listener).toHaveBeenLastCalledWith(15);
  storage(null, null);
  expect(readVolume()).toBe(100);
  stop();
  storage(volumeKey, '5');
  expect(listener).toHaveBeenCalledTimes(2);
  failWrites = true;
  writeVolume(55);
  expect(readVolume()).toBe(55);
});
