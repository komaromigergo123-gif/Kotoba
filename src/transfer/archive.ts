import JSZip from 'jszip';
import { z } from 'zod';
import { db } from '../db/database';
import { rowHash } from '../sync/rowHash';
import { checkImportEntries, MAX_IMPORT_BYTES, ZIP_LIMITS } from './limits';
import {
  correctedEntry,
  fileStem,
  makeNativePack,
  packEntrySchema,
  readPackJSON,
  stable,
  type PackExportOptions,
} from './packFormat';
import { inflate } from './xlsx';

/**
 * Several packs in one ZIP (v0.17.7, D54): one ordinary pack file each, in a directory per folder,
 * and a manifest with the exact folder names. The files may be edited and zipped again with any
 * tool before they are imported; entries carry references, so the corrections find their words.
 */
const MANIFEST = 'kotoba-packs.json';
const manifestSchema = z.object({
  format: z.literal('kotoba-packs'),
  version: z.literal(1),
  folders: z.array(z.object({ name: z.string().trim().min(1), ref: z.string().optional() })),
  packs: z.array(
    z.object({
      file: z.string().min(1),
      folder: z.number().int().nonnegative().nullable(),
      ref: z.string().optional(),
    }),
  ),
});
type Manifest = z.infer<typeof manifestSchema>;
export type ArchiveContents = {
  folders: { name: string; ref?: string }[];
  packs: {
    name: string;
    description: string;
    folder: number | null;
    /** The pack it was exported from, when that is in this library. */
    ref?: string;
    /** Indexes into `vocabulary`; a word in several packs is reviewed once. */
    words: number[];
  }[];
  vocabulary: unknown[];
};

/** Which pack or folder an archive names, without stating a database ID. */
export const placeReference = (id: string) => rowHash('place', id);

const refuse = (message: string) => new Error(`${message} Nothing was imported.`);
const limit = () =>
  new Error(
    'Choose a smaller selection. A ZIP can hold up to 256 packs, 50,000 entries and 64 MB of text.',
  );

/** Names that differ only in case or form would overwrite each other when extracted. */
function uniqueNames(...reserved: string[]) {
  const key = (name: string) => name.normalize('NFKC').toLowerCase();
  const taken = new Set(reserved.map(key));
  return (stem: string, suffix = '') => {
    // Windows reserves these names with any extension.
    const base = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? `${stem}-pack` : stem;
    for (let n = 1; ; n++) {
      const name = `${base}${n === 1 ? '' : ` (${n})`}${suffix}`;
      if (taken.has(key(name))) continue;
      taken.add(key(name));
      return name;
    }
  };
}

export async function makeArchive(ids: string[], options: PackExportOptions) {
  if (!ids.length || ids.length > ZIP_LIMITS.packs || new Set(ids).size !== ids.length)
    throw limit();
  const zip = new JSZip();
  const encoder = new TextEncoder();
  const manifest: Manifest = { format: 'kotoba-packs', version: 1, folders: [], packs: [] };
  let size = 0;
  let count = 0;
  const add = (name: string, value: unknown) => {
    const bytes = encoder.encode(JSON.stringify(value, null, 1));
    size += bytes.length;
    if (size > ZIP_LIMITS.totalBytes) throw limit();
    if (bytes.length > MAX_IMPORT_BYTES)
      throw new Error(`${name} exceeds the 10 MB limit of one pack. Split the pack first.`);
    zip.file(name, bytes);
  };
  // One consistent read, one serialized pack at a time; nothing is written.
  await db.transaction(
    'r',
    [db.words, db.packs, db.folders, db.examples, db.metadata],
    async () => {
      const folders = new Map((await db.folders.toArray()).map((f) => [f.id, f.name]));
      const packs = (await db.packs.bulkGet(ids)).map((pack) => {
        if (!pack) throw new Error('A selected pack was removed. Select the packs again.');
        return pack;
      });
      // The same library always gives the same file names.
      const place = (id?: string) => folders.get(id ?? '') ?? '';
      const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
      packs.sort(
        (a, b) =>
          Number(!place(a.folderId)) - Number(!place(b.folderId)) ||
          compare(place(a.folderId), place(b.folderId)) ||
          compare(a.folderId ?? '', b.folderId ?? '') ||
          compare(a.name, b.name) ||
          compare(a.id, b.id),
      );
      const top = uniqueNames(MANIFEST);
      const places = new Map<string, { index: number; directory: string; name: typeof top }>();
      for (const pack of packs) {
        let at: { index: number; directory: string; name: typeof top } | undefined;
        if (pack.folderId && folders.has(pack.folderId)) {
          at = places.get(pack.folderId);
          if (!at) {
            const name = folders.get(pack.folderId)!;
            at = {
              index: manifest.folders.length,
              directory: `${top(fileStem(name) || 'folder')}/`,
              name: uniqueNames(),
            };
            places.set(pack.folderId, at);
            manifest.folders.push({ name, ref: placeReference(pack.folderId) });
          }
        }
        const content = await makeNativePack(pack.id, { ...options, refs: true });
        checkImportEntries(content.vocabulary.length);
        count += content.vocabulary.length;
        if (count > ZIP_LIMITS.words) throw limit();
        const file =
          (at?.directory ?? '') + (at?.name ?? top)(fileStem(pack.name) || 'pack', '.kotoba.json');
        add(file, content);
        manifest.packs.push({ file, folder: at?.index ?? null, ref: placeReference(pack.id) });
      }
    },
  );
  add(MANIFEST, manifest);
  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  if (bytes.byteLength > ZIP_LIMITS.bytes) throw limit();
  return bytes;
}

const unsafe = (path: string) =>
  /^\/|^[a-z]:/i.test(path) || /[\\\u0000-\u001f]/.test(path) || path.split('/').includes('..');
/** Files an operating system adds to a ZIP. */
const systemFile = (path: string) =>
  path.startsWith('__MACOSX/') || /(?:^|\/)(?:\.[^/]*|Thumbs\.db|desktop\.ini)$/i.test(path);

/** Reads an archive for review. Anything unsafe, damaged or unknown refuses the whole file. */
export async function readArchive(file: File): Promise<ArchiveContents> {
  if (file.size > ZIP_LIMITS.bytes) throw refuse('A ZIP file can be up to 32 MB.');
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw refuse('Could not read this ZIP file. It may be damaged or protected with a password.');
  }
  const all = Object.values(zip.files);
  // JSZip resolves unsafe names; the original ones are judged.
  if (all.some((entry) => unsafe(entry.unsafeOriginalName ?? entry.name)))
    throw refuse('This ZIP file has unsafe file names.');
  const entries = all.filter((entry) => !entry.dir && !systemFile(entry.name));
  const strange = entries.find(({ name }) => !/\.json$/i.test(name));
  if (strange) throw refuse(`${strange.name} is not a Kotoba pack.`);
  if (entries.length > ZIP_LIMITS.packs + 1) throw refuse('A ZIP file can hold up to 256 packs.');
  let total = 0;
  const read = async (entry: JSZip.JSZipObject) => {
    const chunks: Uint8Array[] = [];
    const packed = (entry as unknown as { _data?: { compressedSize?: number } })._data
      ?.compressedSize;
    let refusal: Error | undefined;
    try {
      total += await inflate(
        entry,
        (bytes) =>
          (refusal =
            bytes > MAX_IMPORT_BYTES
              ? refuse(`${entry.name} is larger than 10 MB.`)
              : total + bytes > ZIP_LIMITS.totalBytes
                ? refuse('This ZIP file expands beyond 64 MB.')
                : packed && bytes > ZIP_LIMITS.ratioFrom && bytes / packed > ZIP_LIMITS.ratio
                  ? refuse('This ZIP file expands far beyond its size.')
                  : undefined),
        (chunk) => chunks.push(chunk),
      );
      const text = await new Blob(chunks as BlobPart[]).arrayBuffer();
      return new TextDecoder('utf-8', { fatal: true }).decode(text);
    } catch {
      throw refusal ?? refuse(`${entry.name} is damaged.`);
    }
  };
  const listed = zip.file(MANIFEST);
  const manifest = listed ? readManifest(await read(listed)) : undefined;
  const known = new Map(manifest?.packs.map((pack) => [pack.file, pack]));
  const result: ArchiveContents = {
    folders: (manifest?.folders ?? []).map(({ name, ref }) => ({ name, ref })),
    packs: [],
    vocabulary: [],
  };
  const directories = new Map<string, number>();
  const shared = new Map<string, number>();
  let count = 0;
  for (const entry of entries) {
    if (entry.name === MANIFEST) continue;
    const text = await read(entry);
    const pack = (() => {
      try {
        if (/^\uFEFF?\s*\{\s*"format"\s*:\s*"kotoba"/.test(text))
          throw new Error(
            'This is a full Kotoba backup. Restore it in Settings → Data & backups. Nothing was imported.',
          );
        return readPackJSON(text);
      } catch (error) {
        const reason = error instanceof Error && !(error instanceof z.ZodError);
        throw new Error(
          `${entry.name}: ${reason ? error.message : 'This is not a Kotoba pack. Nothing was imported.'}`,
        );
      }
    })();
    count += pack.vocabulary.length;
    if (count > ZIP_LIMITS.words) throw refuse('A ZIP file can hold up to 50,000 entries.');
    const place = known.get(entry.name);
    let folder = place?.folder ?? null;
    if (folder !== null && !result.folders[folder])
      throw refuse(`${MANIFEST} in this ZIP file is damaged.`);
    // A pack the manifest does not list belongs to the folder its directory names.
    const parent = place ? undefined : entry.name.split('/').at(-2);
    if (parent) {
      if (!directories.has(parent)) {
        const same = result.folders.findIndex(({ name }) => name === parent);
        directories.set(parent, same < 0 ? result.folders.push({ name: parent }) - 1 : same);
      }
      folder = directories.get(parent)!;
    }
    const inside = new Set<number>();
    const words = pack.vocabulary.map((raw) => {
      const index = shareEntry(raw, shared, result.vocabulary, inside);
      inside.add(index);
      return index;
    });
    result.packs.push({
      name: pack.name,
      description: pack.description ?? '',
      folder,
      ref: place?.ref,
      words,
    });
  }
  if (!result.packs.length) throw refuse('This ZIP file has no packs.');
  return result;
}

/**
 * The reviewed entry a pack's entry stands for. A word exported with several packs is in each of
 * their files; a correction made in one of them counts for all.
 */
function shareEntry(
  raw: unknown,
  shared: Map<string, number>,
  vocabulary: unknown[],
  inside: Set<number>,
) {
  const parsed = packEntrySchema.safeParse(raw);
  const entry = parsed.data;
  const key = entry?.ref ? `ref:${entry.ref.id}` : stable(raw);
  const index = shared.get(key);
  // Repeated within one pack, it is left for the review to point out.
  if (index === undefined || inside.has(index)) {
    if (index === undefined) shared.set(key, vocabulary.length);
    return vocabulary.push(raw) - 1;
  }
  if (!entry?.ref) return index;
  const earlier = packEntrySchema.parse(vocabulary[index]);
  if (stable(earlier) === stable(entry) || !correctedEntry(entry)) return index;
  if (correctedEntry(earlier))
    throw refuse(
      `${entry.japanese} is corrected differently in two packs of this ZIP file. Correct it in one of them.`,
    );
  vocabulary[index] = raw;
  return index;
}

function readManifest(text: string) {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = undefined;
  }
  const version = (data as { version?: unknown } | undefined)?.version;
  if (typeof version === 'number' && version > 1)
    throw new Error('This file was made with a newer Kotoba. Update Kotoba, then import it again.');
  const manifest = manifestSchema.safeParse(data);
  if (!manifest.success) throw refuse(`${MANIFEST} in this ZIP file is damaged.`);
  return manifest.data;
}
