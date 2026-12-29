import { db } from '../db/database';
import { now, uid, wordSchema, type Word } from '../domain/models';
import { previewRows } from '../transfer/files';

export async function captureCandidates(word: Word) {
  const preview = await previewRows([
    { japanese: word.japanese, reading: word.reading, meanings: JSON.stringify(word.meanings) },
  ]);
  return preview.rows[0].candidates;
}
/** The one pack with this name, if any; a name several packs share is never guessed. */
export async function findPackByName(name: string) {
  const found = await db.packs.where('name').equals(name.trim()).toArray();
  if (found.length > 1)
    throw new Error(
      `Several packs are named “${name.trim()}”. Choose one in Packs & practice, or enter another name.`,
    );
  return found.at(0);
}
/**
 * Save a new word, or add an existing entry, to the chosen packs (several since v0.16.7) and an
 * optional new pack, which is created (or found by name) and becomes the remembered default.
 */
export async function saveCapture(
  word: Word,
  destination: string | string[],
  newPackName: string,
  existingId?: string,
  /** The existing entry as compared, and as it should be saved with the chosen additions. */
  merge?: { compared: Word; merged: Word },
) {
  return db.transaction('rw', db.library, async () => {
    const chosen = (Array.isArray(destination) ? destination : [destination]).filter(Boolean);
    let created: string | undefined;
    if (newPackName.trim()) {
      const found = await findPackByName(newPackName);
      created = found?.id ?? uid();
      if (!found)
        await db.packs.add({
          id: created,
          name: newPackName.trim(),
          description: '',
          starter: false,
          wordOrder: [],
        });
    }
    const packIds = [...new Set([...(created ? [created] : []), ...chosen])];
    const packs = await Promise.all(packIds.map((id) => db.packs.get(id)));
    if (packs.some((pack) => !pack)) throw new Error('Choose an available pack.');
    const existing = existingId ? await db.words.get(existingId) : undefined;
    if (existingId && !existing) throw new Error('This entry was removed. Check duplicates again.');
    // The comparison was made against this exact entry; another one needs a new comparison.
    if (existing && merge && JSON.stringify(existing) !== JSON.stringify(merge.compared))
      throw new Error('This entry changed. Go back and compare again before saving.');
    const value = wordSchema.parse({
      ...((existing && merge?.merged) ?? existing ?? word),
      packIds: [...new Set([...(existing?.packIds ?? word.packIds), ...packIds])],
      archived: false,
      updatedAt: now(),
    });
    await db.words.put(value);
    for (const pack of packs)
      await db.packs.update(pack!.id, {
        wordOrder: [...new Set([...(pack!.wordOrder ?? []), value.id])],
      });
    const packId = packIds[0] ?? '';
    await db.settings.update('user', { lastCapturePackId: packId });
    await db.undoCheckpoints.clear();
    return { word: value, packId };
  });
}
