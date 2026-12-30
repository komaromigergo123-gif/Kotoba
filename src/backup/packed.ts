import { canCompress, MAX_BACKUP_BYTES, textOf } from './archive';

/** JSON kept compressed on the device (v0.18.0), such as the copies synchronization saves. */
export type Packed = { gzip: boolean; data: Uint8Array<ArrayBuffer> };

const bytesOf = async (stream: ReadableStream | Blob) =>
  new Uint8Array(await new Response(stream).arrayBuffer());

export async function packJson(value: unknown): Promise<Packed> {
  const blob = new Blob([JSON.stringify(value)]);
  return canCompress()
    ? {
        gzip: true,
        data: await bytesOf(blob.stream().pipeThrough(new CompressionStream('gzip') as never)),
      }
    : { gzip: false, data: await bytesOf(blob) };
}
export const packFile = async (file: Blob, gzip: boolean): Promise<Packed> => ({
  gzip,
  data: await bytesOf(file),
});
export const packedFile = ({ gzip, data }: Packed) =>
  new Blob([data], { type: gzip ? 'application/gzip' : 'application/json' });
export async function unpackJson<T>({ gzip, data }: Packed): Promise<T> {
  const parts: string[] = [];
  for await (const part of textOf(new Blob([data]), gzip, MAX_BACKUP_BYTES)) parts.push(part);
  return JSON.parse(parts.join('')) as T;
}
