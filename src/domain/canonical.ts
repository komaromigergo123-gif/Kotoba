/** The one text of a record that synchronization compares, hashes and stores. */
// A snapshot repeats the same field names thousands of times. Keep quoted keys bounded
// (some dictionary keys are user data), and sort keys directly without entry tuples.
const quotedKeys = new Map<string, string>();
export function field(key: string) {
  const cached = quotedKeys.get(key);
  if (cached) return cached;
  const text = JSON.stringify(key) + ':';
  if (quotedKeys.size < 512 && key.length <= 64) quotedKeys.set(key, text);
  return text;
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const object = value as Record<string, unknown>;
  const fields: string[] = [];
  for (const key of Object.keys(object).sort()) {
    const item = object[key];
    if (item !== undefined) fields.push(field(key) + canonical(item));
  }
  return `{${fields.join(',')}}`;
}
