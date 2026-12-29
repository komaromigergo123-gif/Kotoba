import { db } from '../db/database';
import { type Example, type Pack, type PackFolder, type Word, uid } from '../domain/models';
import { sameRecord } from '../domain/sameRecord';
import { recordPackUnlocks } from '../guided/progression';
import { readExclusions } from '../vocabulary/exclusionRows';
import { placeReference, type ArchiveContents } from './archive';
import { recordRollback } from './rollback';

export type ArchivePlacement = Omit<ArchiveContents, 'vocabulary'> & { keepFolders: boolean };

/**
 * Puts the reviewed words into the archive's packs. A pack goes to the one it was exported from,
 * wherever that is now, else to one with the same name in the same folder, else to a new pack.
 * No pack or folder here is claimed twice, and nothing unchanged is written.
 */
export async function placeArchive(
  archive: ArchivePlacement,
  folderId: string | undefined,
  resolved: (string | null)[],
  before: { words: Word[]; examples: Example[] },
  changed: Map<string, Word>,
  exampleIds: string[],
) {
  const packs = await db.packs.toArray();
  const folders = await db.folders.toArray();
  const byReference = new Map(packs.map((pack) => [placeReference(pack.id), pack]));
  const used = new Set<string>();
  const priors = archive.packs.map((pack) => {
    const own = archive.keepFolders && pack.ref ? byReference.get(pack.ref) : undefined;
    if (!own || used.has(own.id)) return;
    used.add(own.id);
    return own;
  });

  const created: PackFolder[] = [];
  const claimed = new Set<string>();
  const existingFolders = archive.folders.map(({ name, ref }) => {
    const folder =
      folders.find((item) => ref === placeReference(item.id)) ??
      folders.find((item) => item.name === name && !claimed.has(item.id));
    if (folder) claimed.add(folder.id);
    return folder?.id;
  });
  const folderAt = (index: number) =>
    (existingFolders[index] ??= (() => {
      const folder = { id: uid(), name: archive.folders[index].name };
      created.push(folder);
      return folder.id;
    })());

  const excluded = new Map<string, Set<string>>();
  for (const { packId, wordId } of await readExclusions(db.metadata)) {
    const set = excluded.get(packId) ?? new Set<string>();
    set.add(wordId);
    excluded.set(packId, set);
  }
  const written: Pack[] = [];
  const existing: string[] = [];
  const touched: string[] = [];
  for (const [i, pack] of archive.packs.entries()) {
    const ids = [...new Set(pack.words.flatMap((index) => resolved[index] ?? []))];
    let prior = priors[i];
    let folder = folderId;
    if (!prior) {
      if (archive.keepFolders) folder = pack.folder === null ? undefined : folderAt(pack.folder);
      const known = new Set(folders.map((item) => item.id));
      const matches = packs.filter(
        (item) =>
          item.name === pack.name &&
          (known.has(item.folderId ?? '') ? item.folderId : undefined) === folder &&
          !used.has(item.id),
      );
      prior =
        matches.find(
          (item) => ids.length && ids.every((id) => changed.get(id)?.packIds.includes(item.id)),
        ) ?? matches[0];
      if (prior) used.add(prior.id);
    }
    const id = prior?.id ?? uid();
    if (prior) existing.push(id);
    touched.push(id);
    const joining: string[] = [];
    for (const wordId of ids) {
      // A word excluded from the pack here stays excluded; only its content is updated.
      if (excluded.get(id)?.has(wordId)) continue;
      const word = changed.get(wordId)!;
      if (word.packIds.includes(id)) continue;
      joining.push(wordId);
      changed.set(wordId, { ...word, packIds: [...word.packIds, id] });
    }
    if (prior && !joining.length) continue;
    written.push({
      ...(prior ?? {
        id,
        name: pack.name,
        description: pack.description,
        folderId: folder,
        starter: false,
      }),
      wordOrder: [...new Set([...(prior?.wordOrder ?? []), ...joining])],
    });
  }
  const saved = new Map(before.words.map((word) => [word.id, word]));
  if (existing.length) await recordPackUnlocks(existing);
  await db.folders.bulkAdd(created);
  await db.packs.bulkPut(written);
  const updated = [...changed.values()].filter((word) => !sameRecord(word, saved.get(word.id)));
  await db.words.bulkPut(updated);
  if (existing.length) await recordPackUnlocks(existing);
  const count = archive.packs.length;
  return recordRollback(
    `${count} ${count === 1 ? 'pack' : 'packs'}`,
    { ...before, packs },
    {
      words: updated.map((word) => word.id),
      examples: exampleIds,
      packs: touched,
      folders: created,
    },
  );
}
