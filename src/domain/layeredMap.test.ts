import { expect, it } from 'vitest';
import { LayeredMap } from './layeredMap';

it('stays equal to a copied map through many small changes', () => {
  let random = 7;
  const next = (n: number) => (random = (random * 48271) % 2147483647) % n;
  let expected = new Map<string, number>(Array.from({ length: 500 }, (_, i) => [`k${i}`, i]));
  let map: ReadonlyMap<string, number> = expected;
  for (let step = 0; step < 1500; step++) {
    const changes = new Map<string, number | undefined>();
    for (let i = next(3); i >= 0; i--)
      changes.set(`k${next(700)}`, next(4) ? step + 1000 : undefined);
    const before = map;
    const kept = [before.size, before.get('k1'), before.has('k650')];
    map = LayeredMap.with(map, changes);
    expected = new Map(expected);
    for (const [key, value] of changes)
      if (value === undefined) expected.delete(key);
      else expected.set(key, value);
    expect(map.size).toBe(expected.size);
    for (const key of changes.keys()) {
      expect(map.get(key)).toBe(expected.get(key));
      expect(map.has(key)).toBe(expected.has(key));
    }
    // The map it came from is unchanged.
    expect([before.size, before.get('k1'), before.has('k650')]).toEqual(kept);
    if (step % 100) continue;
    const sorted = (entries: Iterable<[string, number]>) => [...entries].sort();
    expect(sorted(map)).toEqual(sorted(expected));
    expect([...map.keys()].sort()).toEqual([...expected.keys()].sort());
    expect([...map.values()].sort()).toEqual([...expected.values()].sort());
    const visited = new Map<string, number>();
    map.forEach((value, key) => visited.set(key, value));
    expect(sorted(visited)).toEqual(sorted(expected));
  }
});

it('does not visit the entries it shares', () => {
  const base = new Map<string, number>(Array.from({ length: 1000 }, (_, i) => [`k${i}`, i]));
  let visited = 0;
  const watched = new Proxy(base, {
    get(target, key) {
      if (key === 'size') return target.size;
      const value = Reflect.get(target, key) as unknown;
      if (key === Symbol.iterator || key === 'entries' || key === 'forEach') visited++;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  let map: ReadonlyMap<string, number> = watched;
  for (let i = 0; i < 200; i++) map = LayeredMap.with(map, new Map([[`k${i}`, -1]]));
  expect(map.get('k3')).toBe(-1);
  expect(map.get('k900')).toBe(900);
  expect(visited).toBe(0);
});
