import { beforeEach, expect, it, vi } from 'vitest';
import { audioCache } from '../pronunciation/neural';
import { clearAccountCaches, clearTabNotes } from './leaveDevice';

function storage(entries: Record<string, string>) {
  const store = { ...entries } as Record<string, string>;
  Object.defineProperties(store, {
    getItem: { value: (key: string) => store[key] ?? null },
    setItem: { value: (key: string, value: string) => (store[key] = value) },
    removeItem: { value: (key: string) => delete store[key] },
  });
  return store;
}
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await audioCache.delete();
  await audioCache.open();
});
const seed = async () => {
  await audioCache.saveAudio(JSON.stringify(['azure-v1-mp3', '秘密']), new Blob(['a']));
  expect(await audioCache.entries.count()).toBe(1);
};
it('removes recordings with their readable index, journals, notes and analyzed sentences', async () => {
  await seed();
  const local = storage({
    'kotoba-exam-draft:s:tab': '{}',
    'kotoba.packFolder': '/packs/folders/x',
    'kotoba.voiceVolume': '40',
    'sb-project-auth-token': 'kept for the auth client',
  });
  const tab = storage({
    'kotoba-editor-draft:w': '{}',
    'kotoba.practiceOrigin.s': '/',
    'kotoba-tab': 't',
  });
  const deleted: string[] = [];
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', tab);
  vi.stubGlobal('caches', { delete: async (name: string) => !!deleted.push(name) });
  expect(await clearAccountCaches()).toEqual([]);
  expect(await audioCache.recordings.count()).toBe(0);
  // The index keys spell out what was played; clearing only the recordings left them behind.
  expect(await audioCache.entries.count()).toBe(0);
  expect((await audioCache.stats()).bytes).toBe(0);
  expect(Object.keys(local)).toEqual(['kotoba.voiceVolume', 'sb-project-auth-token']);
  expect(Object.keys(tab)).toEqual(['kotoba-tab']);
  expect(deleted).toEqual(['kotoba-furigana-results']);
});
it('clears every store that works when browser features are missing or fail', async () => {
  await seed();
  const throwing = new Proxy(
    {},
    {
      ownKeys: () => {
        throw new Error('Denied');
      },
    },
  );
  vi.stubGlobal('localStorage', throwing);
  vi.stubGlobal('sessionStorage', throwing);
  vi.stubGlobal('caches', undefined);
  // A damaged index: the whole store is deleted instead.
  vi.spyOn(audioCache, 'clearAudio').mockRejectedValueOnce(new Error('Damaged'));
  expect(() => clearTabNotes()).not.toThrow();
  expect(await clearAccountCaches()).toEqual([]);
  await audioCache.open();
  expect(await audioCache.entries.count()).toBe(0);
});
it('reports a store that could not be removed', async () => {
  vi.stubGlobal('caches', {
    delete: async () => {
      throw new Error('Blocked');
    },
  });
  expect(await clearAccountCaches()).toEqual(['sentence readings']);
});
