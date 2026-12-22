import Dexie from 'dexie';
import { expect, it, vi } from 'vitest';
import { AudioCache, MAX_RECORDS } from './neural';

it('migrates existing v1 audio without clearing it and counts replacements atomically across connections', async () => {
  const name = 'synthetic-cache-upgrade';
  const legacy = new Dexie(name);
  legacy.version(1).stores({ recordings: 'key,used' });
  await legacy
    .table('recordings')
    .put({ key: 'existing', bytes: 3, used: 1, blob: new Blob(['old']) });
  legacy.close();
  const cache = new AudioCache(name),
    other = new AudioCache(name);
  expect((await cache.getAudio('existing'))?.size).toBe(3);
  expect(await cache.stats()).toMatchObject({ count: 1, bytes: 3 });
  await Promise.all([
    cache.saveAudio('one', new Blob(['one'])),
    other.saveAudio('two', new Blob(['two'])),
  ]);
  expect(await cache.stats()).toMatchObject({ count: 3, bytes: 9 });
  await cache.saveAudio('one', new Blob(['replacement']));
  expect(await other.stats()).toMatchObject({ count: 3, bytes: 17 });
  other.close();
  await cache.delete();
});
it('evicts by metadata LRU and bytes without enumerating recording blobs; rolls back failed writes', async () => {
  const cache = new AudioCache('synthetic-cache-lru');
  await cache.setLimit(1048576);
  const clock = vi.spyOn(Date, 'now');
  clock.mockReturnValue(1);
  await cache.saveAudio('one', new Blob(['x'.repeat(600000)]));
  clock.mockReturnValue(2);
  await cache.saveAudio('two', new Blob(['x'.repeat(400000)]));
  clock.mockReturnValue(3);
  await cache.getAudio('one');
  const reads = vi.spyOn(cache.recordings, 'toArray');
  clock.mockReturnValue(4);
  await cache.saveAudio('three', new Blob(['x'.repeat(400000)]));
  expect(await cache.entries.get('two')).toBeUndefined();
  expect(await cache.stats()).toMatchObject({ count: 2, bytes: 1000000 });
  expect(reads).not.toHaveBeenCalled();
  const write = vi
    .spyOn(cache.recordings, 'put')
    .mockRejectedValueOnce(new Error('synthetic write failure'));
  await expect(cache.saveAudio('four', new Blob(['x']))).rejects.toThrow('synthetic write failure');
  expect(await cache.stats()).toMatchObject({ count: 2, bytes: 1000000 });
  write.mockRestore();
  clock.mockRestore();
  await cache.clearAudio();
  expect(await cache.stats()).toMatchObject({ count: 0, bytes: 0, limit: 1048576 });
  await cache.delete();
});
it('enforces the 10,000 entry limit with bounded metadata eviction at representative scale', async () => {
  const cache = new AudioCache('synthetic-cache-scale');
  const rows = Array.from({ length: MAX_RECORDS }, (_, i) => ({
    key: String(i),
    used: i,
    bytes: 1,
  }));
  await cache.transaction('rw', cache.tables, async () => {
    await cache.entries.bulkPut(rows);
    await cache.recordings.bulkPut(rows.map((r) => ({ ...r, blob: new Blob(['x']) })));
    await cache.accounting.put({
      key: 'state',
      count: MAX_RECORDS,
      bytes: MAX_RECORDS,
      limit: 500 * 1048576,
    });
  });
  const start = performance.now();
  await cache.saveAudio('newest', new Blob(['new']));
  console.info(
    `Synthetic 10,000-record cache save: ${(performance.now() - start).toFixed(1)} ms (fake IndexedDB)`,
  );
  expect(await cache.entries.get('0')).toBeUndefined();
  expect(await cache.stats()).toMatchObject({ count: MAX_RECORDS, bytes: MAX_RECORDS + 2 });
  await cache.delete();
});
it('recognizes a kept recording without reading it and never one whose audio is gone (v0.17.0)', async () => {
  const cache = new AudioCache('synthetic-cache-has');
  await cache.saveAudio('kept', new Blob(['audio']));
  await cache.saveAudio('gone', new Blob(['audio']));
  await cache.recordings.delete('gone');
  const read = vi.spyOn(cache.recordings, 'get');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(99);
  expect(await cache.hasAudio('kept')).toBe(true);
  expect(await cache.hasAudio('gone')).toBe(false);
  expect(await cache.hasAudio('never')).toBe(false);
  expect(read).not.toHaveBeenCalled();
  // Preparing a recording keeps it from being the next one evicted.
  expect((await cache.entries.get('kept'))?.used).toBe(99);
  clock.mockRestore();
  read.mockRestore();
  await cache.delete();
});
