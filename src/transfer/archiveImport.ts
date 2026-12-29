import { db } from '../db/database';
import { type Pack, type PackFolder, type Word, uid } from '../domain/models';
import { recordPackUnlocks } from '../guided/progression';
import { readExclusions } from '../vocabulary/exclusionRows';
import type { ArchiveContents } from './archive';
import { recordRollback } from './rollback';

export type ArchivePlacement = Omit<ArchiveContents, 'vocabulary'> & { keepFolders: boolean };

// Each folder/pack in the ZIP can claim at most one existing namesake. Prefer
// membership when names collide. Never use a file-supplied database key.
export async function placeArchive(
  archive: ArchivePlacement,
  folderId: string | undefined,
  resolved: (string | null)[],
  library: Word[],
  changed: Map<string, Word>,
  exampleIds: string[],
) {
  const before = await db.packs.toArray();
  const folders = await db.folders.toArray();
  const created: PackFolder[] = [];
  const claimed = new Set<string>();
  const destinations = archive.keepFolders
    ? archive.folders.map((name) => {
        const existing = folders.find((f) => f.name === name && !claimed.has(f.id));
        if (existing) {
          claimed.add(existing.id);
          return existing.id;
        }
        const folder = { id: uid(), name };
        created.push(folder);
        return folder.id;
      })
    : [];
  const excluded = new Map<string, Set<string>>();
  for (const { packId, wordId } of await readExclusions(db.metadata)) {
    const set = excluded.get(packId) ?? new Set<string>();
    set.add(wordId);
    excluded.set(packId, set);
  }
  const touched: Pack[] = [];
  const existing: string[] = [];
  const used = new Set<string>();
  for (const pack of archive.packs) {
    const folder = archive.keepFolders
      ? pack.folder === null
        ? undefined
        : destinations[pack.folder]
      : folderId;
    const ids = pack.words.flatMap((index) => resolved[index] ?? []);
    const matches = before.filter(
      (p) => p.name === pack.name && p.folderId === folder && !used.has(p.id),
    );
    const prior =
      matches.find(
        (p) => ids.length && ids.every((id) => changed.get(id)?.packIds.includes(p.id)),
      ) ?? matches[0];
    const id = prior?.id ?? uid();
    if (prior) existing.push(id);
    used.add(id);
    const order = new Set(prior?.wordOrder);
    for (const wordId of ids) {
      if (excluded.get(id)?.has(wordId)) continue;
      order.add(wordId);
      const word = changed.get(wordId)!;
      if (!word.packIds.includes(id))
        changed.set(wordId, { ...word, packIds: [...word.packIds, id] });
    }
    touched.push({
      ...(prior ?? {
        id,
        name: pack.name,
        description: pack.description,
        folderId: folder,
        starter: false,
      }),
      wordOrder: [...order],
    });
  }
  if (existing.length) await recordPackUnlocks(existing);
  await db.folders.bulkAdd(created);
  await db.packs.bulkPut(touched);
  await db.words.bulkPut([...changed.values()]);
  if (existing.length) await recordPackUnlocks(existing);
  return recordRollback(
    `${touched.length} packs`,
    { words: library, examples: [], packs: before },
    { words: changed.keys(), examples: exampleIds, packs: used, folders: created },
  );
}
