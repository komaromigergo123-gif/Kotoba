// Deterministic source-owned PNG icon: a restrained violet Japanese book mark.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
function crc(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const t = Buffer.from(type),
    size = Buffer.alloc(4),
    sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(Buffer.concat([t, data])));
  return Buffer.concat([size, t, data, sum]);
}
for (const [size, file] of [
  [192, 'icon-192.png'],
  [512, 'icon-512.png'],
  [180, 'apple-touch-icon.png'],
]) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      const mark =
        u > 0.25 &&
        u < 0.75 &&
        ((v > 0.3 && v < 0.36) || (v > 0.43 && v < 0.49) || (v > 0.57 && v < 0.7)) &&
        !(u > 0.32 && u < 0.68 && v > 0.62 && v < 0.66);
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      raw.set(mark ? [161, 138, 245, 255] : [16, 16, 22, 255], offset);
    }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  writeFileSync(
    new URL(`../public/${file}`, import.meta.url),
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
