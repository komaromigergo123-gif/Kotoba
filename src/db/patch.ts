/**
 * The difference between two versions of a saved record (v0.18.0, issue #27 phase 3): what the
 * session journal stores for each answer instead of the whole session. Patches are plain data for
 * IndexedDB. Applying one shares every unchanged part with the version it starts from, so records
 * are never modified in place.
 */
export type Patch =
  | { kind: 'value'; value: unknown }
  | { kind: 'fields'; set: Record<string, Patch>; remove?: string[] }
  /** Same length: only the items that changed. */
  | { kind: 'items'; set: Record<number, Patch> }
  /** `remove` items from `at` on are replaced with `add`. */
  | { kind: 'splice'; at: number; remove: number; add: unknown[] };

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is object => !!value && typeof value === 'object';
const has = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/** Whether two saved values are identical, field presence included. */
export function identical(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isObject(a) || !isObject(b)) return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!identical(a[i], b[i])) return false;
    return true;
  }
  const [one, two] = [a as Fields, b as Fields];
  let fields = 0;
  for (const key in one) {
    fields++;
    if (!has(two, key) || !identical(one[key], two[key])) return false;
  }
  for (const _key in two) fields--;
  return fields === 0;
}

/** The patch that turns `from` into `to`; undefined when they are identical. */
export function difference(from: unknown, to: unknown): Patch | undefined {
  if (from === to) return undefined;
  if (Array.isArray(from) && Array.isArray(to)) return listDifference(from, to);
  if (!isObject(from) || !isObject(to) || Array.isArray(from) || Array.isArray(to))
    return identical(from, to) ? undefined : { kind: 'value', value: to };
  const [one, two] = [from as Fields, to as Fields];
  const set: Record<string, Patch> = {};
  const remove: string[] = [];
  for (const key in one) if (!has(two, key)) remove.push(key);
  for (const key in two) {
    if (!has(one, key)) set[key] = { kind: 'value', value: two[key] };
    else {
      const patch = difference(one[key], two[key]);
      if (patch) set[key] = patch;
    }
  }
  if (!remove.length && !Object.keys(set).length) return undefined;
  return { kind: 'fields', set, ...(remove.length ? { remove } : {}) };
}
function listDifference(from: unknown[], to: unknown[]): Patch | undefined {
  const shorter = Math.min(from.length, to.length);
  let start = 0;
  while (start < shorter && identical(from[start], to[start])) start++;
  let end = 0;
  while (end < shorter - start && identical(from[from.length - 1 - end], to[to.length - 1 - end]))
    end++;
  const removed = from.length - start - end;
  const added = to.length - start - end;
  if (!removed && !added) return undefined;
  if (removed !== added || !isObject(to[start]))
    return { kind: 'splice', at: start, remove: removed, add: to.slice(start, start + added) };
  const set: Record<number, Patch> = {};
  for (let i = start; i < start + added; i++) {
    const patch = difference(from[i], to[i]);
    if (patch) set[i] = patch;
  }
  return { kind: 'items', set };
}

/** `value` with the patch applied; `value` itself stays as it was. */
export function patched<T>(value: T, patch: Patch | undefined): T {
  if (!patch) return value;
  switch (patch.kind) {
    case 'value':
      return patch.value as T;
    case 'splice': {
      const list = value as unknown[];
      return [
        ...list.slice(0, patch.at),
        ...patch.add,
        ...list.slice(patch.at + patch.remove),
      ] as T;
    }
    case 'items': {
      const list = (value as unknown[]).slice();
      for (const key in patch.set) list[key] = patched(list[key], patch.set[key]);
      return list as T;
    }
    case 'fields': {
      const next = { ...(value as Fields) };
      for (const key of patch.remove ?? []) delete next[key];
      for (const key in patch.set) next[key] = patched(next[key], patch.set[key]);
      return next as T;
    }
  }
}
