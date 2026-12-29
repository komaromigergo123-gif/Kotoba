/** Changes gathered on top of the same base before both become one new map. */
const MAX_CHANGES = 256;

/**
 * A read-only map with a few entries replaced (v0.17.7). An answer changes one word and one session
 * of a history that holds every one ever practiced; this shares all others instead of copying them,
 * so the cost of an answer does not grow with the years behind it.
 */
export class LayeredMap<V> implements ReadonlyMap<string, V> {
  readonly #base: ReadonlyMap<string, V>;
  readonly #changes: ReadonlyMap<string, V | undefined>;
  readonly size: number;
  private constructor(base: ReadonlyMap<string, V>, changes: ReadonlyMap<string, V | undefined>) {
    this.#base = base;
    this.#changes = changes;
    let size = base.size;
    for (const [key, value] of changes) size += Number(value !== undefined) - Number(base.has(key));
    this.size = size;
  }
  /** `map` with these entries set, or removed where undefined; `map` itself stays as it is. */
  static with<V>(
    map: ReadonlyMap<string, V>,
    changes: ReadonlyMap<string, V | undefined>,
  ): ReadonlyMap<string, V> {
    if (!changes.size) return map;
    const layered = map instanceof LayeredMap ? (map as LayeredMap<V>) : undefined;
    const all = new Map(layered ? [...layered.#changes, ...changes] : changes);
    const next = new LayeredMap(layered ? layered.#base : map, all);
    return all.size > MAX_CHANGES ? new Map(next) : next;
  }
  get(key: string) {
    return this.#changes.has(key) ? this.#changes.get(key) : this.#base.get(key);
  }
  has(key: string) {
    return this.#changes.has(key) ? this.#changes.get(key) !== undefined : this.#base.has(key);
  }
  *entries(): MapIterator<[string, V]> {
    for (const entry of this.#base)
      if (!this.#changes.has(entry[0])) yield entry;
      else {
        const value = this.#changes.get(entry[0]);
        if (value !== undefined) yield [entry[0], value];
      }
    for (const [key, value] of this.#changes)
      if (value !== undefined && !this.#base.has(key)) yield [key, value];
  }
  *keys(): MapIterator<string> {
    for (const [key] of this.entries()) yield key;
  }
  *values(): MapIterator<V> {
    for (const [, value] of this.entries()) yield value;
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  forEach(visit: (value: V, key: string, map: ReadonlyMap<string, V>) => void) {
    for (const [key, value] of this.entries()) visit(value, key, this);
  }
}
