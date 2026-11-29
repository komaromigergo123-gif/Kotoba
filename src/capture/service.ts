import { db } from '../db/database';
import { now, uid, wordSchema, type Word } from '../domain/models';
import { previewRows } from '../transfer/files';

export async function captureCandidates(word: Word) {
  const preview = await previewRows([
    { japanese: word.japanese, reading: word.reading, meanings: JSON.stringify(word.meanings) },
  ]);
  return preview.rows[0].candidates;
}
export async function saveCapture(
  word: Word,
  destination: string,
  newPackName: string,
  existingId?: string,
) {
  return db.transaction('rw', db.tables, async () => {
    let packId = destination;
    if (newPackName.trim()) {
      const found = await db.packs.where('name').equals(newPackName.trim()).first();
      packId = found?.id ?? uid();
      if (!found)
        await db.packs.add({
          id: packId,
          name: newPackName.trim(),
          description: '',
          starter: false,
          wordOrder: [],
        });
    }
    const pack = packId ? await db.packs.get(packId) : undefined;
    if (packId && !pack) throw new Error('Choose an available pack.');
    const existing = existingId ? await db.words.get(existingId) : undefined;
    if (existingId && !existing) throw new Error('This entry was removed. Check duplicates again.');
    const value = wordSchema.parse({
      ...(existing ?? word),
      packIds: [...new Set([...(existing?.packIds ?? word.packIds), ...(pack ? [packId] : [])])],
      archived: false,
      updatedAt: now(),
    });
    await db.words.put(value);
    if (pack)
      await db.packs.update(packId, {
        wordOrder: [...new Set([...(pack.wordOrder ?? []), value.id])],
      });
    await db.settings.update('user', { lastCapturePackId: packId });
    await db.undoCheckpoints.clear();
    return { word: value, packId };
  });
}
