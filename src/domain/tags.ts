export const tagName = (value: string) => value.normalize('NFC').trim().replace(/\s+/gu, ' ');
export const tagKey = (value: string) => tagName(value).toLocaleLowerCase('en');

export function uniqueTags(values: string[]) {
  const tags = new Map<string, string>();
  for (const value of values) {
    const name = tagName(value);
    const key = tagKey(name);
    if (key && !tags.has(key)) tags.set(key, name);
  }
  return [...tags.values()];
}
