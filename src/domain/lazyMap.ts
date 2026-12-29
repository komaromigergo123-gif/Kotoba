/** A value produced on first use and kept; shared by every map that holds it. */
export class Lazy<V> {
  #read?: () => V;
  #value?: V;
  constructor(read: () => V) {
    this.#read = read;
  }
  get value(): V {
    if (this.#read) {
      this.#value = this.#read();
      this.#read = undefined;
    }
    return this.#value!;
  }
  /** The value if it was produced already; never produces it. */
  get known() {
    return this.#read ? undefined : this.#value;
  }
  static of<V>(value: V) {
    const lazy = new Lazy(() => value);
    void lazy.value;
    return lazy;
  }
}

/**
 * A read-only view of a map's entries as another value, produced on use (v0.17.7). It is a `Map`,
 * so code that looks up a few words of a large history costs only those words; iterating produces
 * every value. The entries decide what is kept.
 */
export class LazyMap<V, E = unknown> extends Map<string, V> {
  readonly source: ReadonlyMap<string, E>;
  readonly #pick: (entry: E) => V;
  constructor(source: ReadonlyMap<string, E>, pick: (entry: E) => V) {
    super();
    this.source = source;
    this.#pick = pick;
  }
  override get size() {
    // A debugger or matcher can ask before the field exists.
    return this.source?.size ?? 0;
  }
  override get(key: string) {
    const entry = this.source.get(key);
    return entry === undefined ? undefined : this.#pick(entry);
  }
  override has(key: string) {
    return this.source.has(key);
  }
  override keys() {
    return (this.source as Map<string, E>).keys();
  }
  override *values(): MapIterator<V> {
    for (const entry of this.source.values()) yield this.#pick(entry);
  }
  override *entries(): MapIterator<[string, V]> {
    for (const [key, entry] of this.source) yield [key, this.#pick(entry)];
  }
  override [Symbol.iterator]() {
    return this.entries();
  }
  override forEach(visit: (value: V, key: string, map: Map<string, V>) => void) {
    for (const [key, value] of this.entries()) visit(value, key, this);
  }
  override set(): this {
    throw new Error('This map is read-only.');
  }
  override delete(): boolean {
    throw new Error('This map is read-only.');
  }
  override clear() {
    throw new Error('This map is read-only.');
  }
}
