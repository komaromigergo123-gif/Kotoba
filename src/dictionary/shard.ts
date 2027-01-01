// The same normalization and partition on the build machine and on the device.
// Each request names a group of unrelated keys, never the submitted answer.
export const dictionaryVersion = '2026-12-24';
export const dictionaryKey = (text: string) =>
  text
    .normalize('NFKC')
    .trim()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96));

export function shard(key: string) {
  let index = 0;
  for (let i = 0; i < key.length; i++) index = (Math.imul(index, 31) + key.charCodeAt(i)) >>> 0;
  return `jmdict/${dictionaryVersion}/${index % 1024}.json`;
}

export interface Entry {
  spelling: string;
  reading: string;
  meanings: string[];
}
