/**
 * A 64-bit hash of one synchronized row (v0.17.7), as 16 hex digits. The account keeps the XOR of
 * all of them, and so does every device: equal values after an exchange mean equal libraries,
 * without either side reading its library. It detects mistakes, not forgery: the account's rows
 * are its owner's, and uploads are bound to a SHA-256.
 */
export function rowHash(key: string, text: string) {
  const [b, a] = rowHashParts(key, text);
  return hex(b) + hex(a);
}
/** The hash as its two halves, for sums that stay in memory. */
export function rowHashParts(key: string, text: string): [number, number] {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  // One loop over plain locals: this runs over every synchronized row and every guarded word.
  for (let part = 0; part < 2; part++) {
    const source = part ? text : key;
    for (let i = 0; i < source.length; i++) {
      const code = source.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
      a = (a << 13) | (a >>> 19);
      b = (b << 17) | (b >>> 15);
    }
    if (part) break;
    a = Math.imul(a ^ 0x10000, 2654435761);
    b = Math.imul(b ^ 0x10000, 1597334677);
    a = (a << 13) | (a >>> 19);
    b = (b << 17) | (b >>> 15);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [b, a];
}
const hex = (value: number) => (value >>> 0).toString(16).padStart(8, '0');
export const EMPTY_DIGEST = '0'.repeat(16);
/** Adds a row's hash to a digest, or takes it out again. */
export const toggle = (digest: string, hash: string) =>
  hex(parseInt(digest.slice(0, 8), 16) ^ parseInt(hash.slice(0, 8), 16)) +
  hex(parseInt(digest.slice(8), 16) ^ parseInt(hash.slice(8), 16));
