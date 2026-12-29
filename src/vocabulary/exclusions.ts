import { db } from '../db/database';
import { now } from '../domain/models';
import { recordPackUnlocks } from '../guided/progression';
import { refreshFutureQuestions } from '../practice/editing';
import { exclusionKey } from './exclusionRows';

export async function excludeFromPack(wordId: string, packId: string) {
  await db.transaction('rw', db.library, async () => {
    const [word, pack] = await Promise.all([db.words.get(wordId), db.packs.get(packId)]);
    if (!word) throw new Error('This vocabulary entry was removed.');
    if (!pack) throw new Error('This pack no longer exists.');
    if (!word.packIds.includes(packId)) return;
    await recordPackUnlocks([packId]);
    await db.words.update(wordId, {
      packIds: word.packIds.filter((id) => id !== packId),
      updatedAt: now(),
    });
    await db.metadata.put({ key: exclusionKey(packId, wordId), value: now() });
    await closeEmptyGroups(packId, wordId);
    await recordPackUnlocks([packId]);
    // Pending questions of active sessions drop the word; answered ones stay as they are.
    await refreshFutureQuestions();
  });
}

export async function restoreToPack(wordId: string, packId: string) {
  await db.transaction('rw', db.library, async () => {
    const [word, pack] = await Promise.all([db.words.get(wordId), db.packs.get(packId)]);
    await db.metadata.delete(exclusionKey(packId, wordId));
    if (!word) throw new Error('This vocabulary entry was removed.');
    if (!pack) throw new Error('This pack no longer exists.');
    if (word.packIds.includes(packId)) return;
    await recordPackUnlocks([packId]);
    await db.words.update(wordId, { packIds: [...word.packIds, packId], updatedAt: now() });
    await recordPackUnlocks([packId]);
  });
}

/**
 * A group whose every word left the pack has nothing to introduce or practice: it is complete,
 * so the pack continues with the next group. Restoring a word reopens it (`recoverLearning`).
 */
async function closeEmptyGroups(packId: string, wordId: string) {
  const learning = await db.packLearning.get(packId);
  if (!learning) return;
  const live = new Set(
    (await db.words.where('packIds').equals(packId).toArray())
      .filter((word) => !word.archived)
      .map((word) => word.id),
  );
  let changed = false;
  const groups = learning.groups.map((group) => {
    if (
      group.phase === 'complete' ||
      !group.wordIds.includes(wordId) ||
      group.wordIds.some((id) => live.has(id))
    )
      return group;
    changed = true;
    return { ...group, phase: 'complete' as const, revealedWordId: undefined };
  });
  if (changed) await db.packLearning.put({ ...learning, groups });
}
