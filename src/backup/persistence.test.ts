import { expect, it, vi } from 'vitest';
import { requestPersistentStorage } from './persistence';

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  } as Storage;
}

it('asks once per device and respects a refusal (v0.16.6)', async () => {
  const persist = vi.fn(async () => false);
  const storage = { persisted: async () => false, persist } as unknown as StorageManager;
  const local = memory();
  expect(await requestPersistentStorage(storage, local)).toBe(false);
  expect(await requestPersistentStorage(storage, local)).toBe(false);
  expect(persist).toHaveBeenCalledTimes(1);
});

it('does not ask when storage is already persistent or unsupported', async () => {
  const persist = vi.fn(async () => true);
  const granted = { persisted: async () => true, persist } as unknown as StorageManager;
  expect(await requestPersistentStorage(granted, memory())).toBe(true);
  expect(persist).not.toHaveBeenCalled();
  expect(await requestPersistentStorage({} as StorageManager, memory())).toBeUndefined();
});

it('never asks when it cannot remember having asked', async () => {
  const persist = vi.fn(async () => true);
  const storage = { persisted: async () => false, persist } as unknown as StorageManager;
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
  } as unknown as Storage;
  expect(await requestPersistentStorage(storage, broken)).toBe(false);
  expect(persist).not.toHaveBeenCalled();
});
