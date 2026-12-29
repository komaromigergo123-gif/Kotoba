import JSZip from 'jszip';
import { z } from 'zod';
import { db } from '../db/database';
import { checkImportEntries, MAX_IMPORT_BYTES } from './limits';
import { makeNativePack, packFileName, readPackJSON, type PackExportOptions } from './packFormat';

// Kotoba writes ordinary uncompressed ZIPs. Accept only that profile. No untrusted
// member is ever inflated, extracted to disk or interpreted as a filesystem path.
export const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_PACKS = 256;
const MAX_WORDS = 50000;
const ref = z.number().int().nonnegative().max(MAX_WORDS);
const manifestSchema = z.strictObject({
  format: z.literal('kotoba-packs'),
  version: z.literal(1),
  folders: z.array(z.string().trim().min(1)).max(MAX_PACKS),
  packs: z
    .array(
      z.strictObject({
        file: z.string(),
        folder: ref.nullable(),
        words: z.array(ref),
      }),
    )
    .min(1)
    .max(MAX_PACKS),
});
type Manifest = z.infer<typeof manifestSchema>;
export type ArchiveContents = {
  folders: string[];
  packs: { name: string; description: string; folder: number | null; words: number[] }[];
  vocabulary: unknown[];
};
const limit = () =>
  new Error(
    'Choose a smaller selection. A ZIP can hold up to 256 packs, 50,000 entries and 32 MB in total.',
  );
const invalid = () =>
  new Error('Invalid or unsupported Kotoba ZIP. Choose an unmodified Kotoba pack archive.');
const fileName = (i: number, name: string) =>
  String(i + 1).padStart(3, '0') + '-' + packFileName(name);

export async function makeArchive(ids: string[], options: PackExportOptions) {
  if (!ids.length || ids.length > MAX_PACKS || new Set(ids).size !== ids.length) throw limit();
  const zip = new JSZip();
  const encoder = new TextEncoder();
  const manifest: Manifest = { format: 'kotoba-packs', version: 1, folders: [], packs: [] };
  let size = 0,
    count = 0;
  const add = (name: string, value: unknown) => {
    const bytes = encoder.encode(JSON.stringify(value));
    size += bytes.length;
    if (size > MAX_ARCHIVE_BYTES) throw limit();
    if (bytes.length > MAX_IMPORT_BYTES)
      throw new Error(name + ' exceeds the 10 MB per-file limit.');
    zip.file(name, bytes);
  };
  // One consistent read, one serialized pack at a time. Only ordinal numbers
  // cross the archive boundary, never database IDs or device metadata.
  await db.transaction(
    'r',
    [db.words, db.packs, db.folders, db.examples, db.metadata],
    async () => {
      const folders = new Map((await db.folders.toArray()).map((f) => [f.id, f.name]));
      const folderIds = new Map<string, number>(),
        wordIds = new Map<string, number>();
      for (const id of ids) {
        const pack = await db.packs.get(id);
        if (!pack) throw new Error('A selected pack was removed. Select the packs again.');
        let folder: number | null = null;
        if (pack.folderId && folders.has(pack.folderId)) {
          if (!folderIds.has(pack.folderId)) {
            folderIds.set(pack.folderId, manifest.folders.length);
            manifest.folders.push(folders.get(pack.folderId)!);
          }
          folder = folderIds.get(pack.folderId)!;
        }
        const words: number[] = [];
        const content = await makeNativePack(id, options, (wordId) => {
          if (!wordIds.has(wordId)) wordIds.set(wordId, wordIds.size);
          words.push(wordIds.get(wordId)!);
        });
        checkImportEntries(words.length);
        count += words.length;
        if (count > MAX_WORDS) throw limit();
        const file = fileName(manifest.packs.length, content.name);
        add(file, content);
        manifest.packs.push({ file, folder, words });
      }
    },
  );
  add('manifest.json', manifest);
  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
  if (bytes.byteLength > MAX_ARCHIVE_BYTES) throw limit();
  return bytes;
}

// Check both headers before JSZip can normalize paths, coalesce duplicate names
// or allocate buffers based on declared sizes. No descriptors, encryption or ZIP64.
function directory(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const end = buffer.byteLength - 22;
  if (end < 0 || u32(end) !== 0x06054b50 || u32(end + 4) !== 0 || u16(end + 20) !== 0)
    throw invalid();
  const count = u16(end + 10);
  if (count < 2 || count > MAX_PACKS + 1 || count !== u16(end + 8)) throw invalid();
  let at = u32(end + 16),
    local = 0;
  const start = at;
  if (at + u32(end + 12) !== end) throw invalid();
  const names = new Set<string>();
  const name = (offset: number, n: number) =>
    new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer, offset, n));
  for (let i = 0; i < count; i++) {
    if (u32(at) !== 0x02014b50 || u32(at + 42) !== local || u32(local) !== 0x04034b50)
      throw invalid();
    const length = u16(at + 28),
      size = u32(at + 20);
    const path = name(at + 46, length);
    if (
      !/^(?:manifest\.json|\d{3}-[\p{L}\p{M}\p{N}-]+\.kotoba\.json)$/u.test(path) ||
      names.has(path) ||
      length !== u16(local + 26) ||
      path !== name(local + 30, length) ||
      u16(at + 8) & ~0x800 ||
      u16(local + 6) !== u16(at + 8) ||
      u16(at + 10) ||
      u16(local + 8) ||
      size > MAX_IMPORT_BYTES ||
      size !== u32(at + 24) ||
      size !== u32(local + 18) ||
      size !== u32(local + 22) ||
      u32(at + 16) !== u32(local + 14)
    )
      throw invalid();
    names.add(path);
    local += 30 + length + u16(local + 28) + size;
    at += 46 + length + u16(at + 30) + u16(at + 32);
  }
  if (at !== end || local !== start || !names.delete('manifest.json')) throw invalid();
  return names;
}

export async function readArchive(file: File): Promise<ArchiveContents> {
  if (file.size > MAX_ARCHIVE_BYTES) throw limit();
  try {
    const buffer = await file.arrayBuffer();
    const files = directory(buffer);
    const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    const read = async (path: string) => {
      const entry = zip.file(path);
      if (!entry || entry.unsafeOriginalName !== path) throw invalid();
      return new TextDecoder('utf-8', { fatal: true }).decode(await entry.async('uint8array'));
    };
    const manifest = manifestSchema.parse(JSON.parse(await read('manifest.json')));
    const result: ArchiveContents = { folders: manifest.folders, packs: [], vocabulary: [] };
    let count = 0;
    for (const { file, folder, words } of manifest.packs) {
      if (
        !files.delete(file) ||
        (folder !== null && !manifest.folders[folder]) ||
        new Set(words).size !== words.length
      )
        throw invalid();
      const pack = readPackJSON(await read(file));
      if (
        file !== fileName(result.packs.length, pack.name) ||
        words.length !== pack.vocabulary.length
      )
        throw invalid();
      count += words.length;
      if (count > MAX_WORDS) throw limit();
      for (const [i, index] of words.entries()) {
        const entry = pack.vocabulary[i];
        if (index === result.vocabulary.length) result.vocabulary.push(entry);
        else if (
          index > result.vocabulary.length ||
          JSON.stringify(result.vocabulary[index]) !== JSON.stringify(entry)
        )
          throw invalid();
      }
      result.packs.push({ name: pack.name, description: pack.description ?? '', folder, words });
    }
    if (
      files.size ||
      new Set(result.packs.flatMap((p) => (p.folder === null ? [] : [p.folder]))).size !==
        manifest.folders.length
    )
      throw invalid();
    return result;
  } catch {
    throw invalid();
  }
}
