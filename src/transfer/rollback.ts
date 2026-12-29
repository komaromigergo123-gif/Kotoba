import { db } from '../db/database';
import { now, type Example, type Pack, type PackFolder, type Word } from '../domain/models';
import { refreshFutureQuestions } from '../practice/editing';
import { sameRecord } from '../domain/sameRecord';

/**
 * Undo for the last import (v0.17.0, decision 48). Each import stores, in the same transaction,
 * the records it created or replaced. The row is device state: never backed up or synchronized,
 * and removed with the account's other local data.
 */
const KEY = 'import-rollback';
/** `after` is null for a record the import removed. */
type Change<T> = { before: T | null; after: T | null };
const idOf = <T extends { id: string }>({ before, after }: Change<T>) => (after ?? before)!.id;
export interface ImportRollback {
  at: string;
  label: string;
  words: Change<Word>[];
  examples: Change<Example>[];
  packs: Change<Pack>[];
  folders?: PackFolder[];
  /** Import receipt written with a pack, removed with it. */
  receipt?: string;
}

/** Call inside the import's transaction with the state before its first write. */
export async function recordRollback(
  label: string,
  before: { words: Word[]; examples: Example[]; packs: Pack[] },
  touched: {
    words: Iterable<string>;
    examples: Iterable<string>;
    packs: Iterable<string>;
    folders?: PackFolder[];
  },
  receipt?: string,
) {
  const pair = async <T extends { id: string }>(
    saved: T[],
    ids: Iterable<string>,
    read: (ids: string[]) => Promise<(T | undefined)[]>,
  ) => {
    const old = new Map(saved.map((row) => [row.id, row]));
    const touched = [...new Set(ids)];
    const rows = await read(touched);
    return touched.flatMap((id, i) => {
      const change = { before: old.get(id) ?? null, after: rows[i] ?? null };
      return sameRecord(change.before, change.after) ? [] : [change];
    });
  };
  const value: ImportRollback = {
    at: now(),
    label,
    words: await pair(before.words, touched.words, (ids) => db.words.bulkGet(ids)),
    examples: await pair(before.examples, touched.examples, (ids) => db.examples.bulkGet(ids)),
    packs: await pair(before.packs, touched.packs, (ids) => db.packs.bulkGet(ids)),
    ...(touched.folders?.length ? { folders: touched.folders } : {}),
    receipt,
  };
  const imported = !!(
    value.words.length ||
    value.examples.length ||
    value.packs.length ||
    value.folders?.length
  );
  if (imported) await db.deviceState.put({ key: KEY, value });
  return imported;
}

export const readRollback = async () =>
  (await db.deviceState.get(KEY))?.value as ImportRollback | undefined;

/**
 * Restores the library to its state before the last import, all or nothing. Refused when an
 * imported record changed since, or a created word already has practice history.
 */
export async function undoImport() {
  await db.transaction('rw', db.tables, async () => {
    const saved = await readRollback();
    if (!saved) throw new Error('There is no import to undo.');
    const check = async <T extends { id: string }>(
      changes: Change<T>[],
      read: (ids: string[]) => Promise<(T | undefined)[]>,
    ) => {
      const live = await read(changes.map(idOf));
      if (changes.some(({ after }, i) => !sameRecord(after, live[i] ?? null)))
        throw new Error(
          'The imported content changed after the import, so it was left as it is. Nothing was undone.',
        );
    };
    await check(saved.words, (ids) => db.words.bulkGet(ids));
    await check(saved.examples, (ids) => db.examples.bulkGet(ids));
    // A pack's activity date and word order can move on without affecting the undo.
    const createdWords = saved.words.flatMap((c) => (c.before ? [] : [idOf(c)]));
    const createdPacks = saved.packs.flatMap((c) => (c.before ? [] : [idOf(c)]));
    const created = new Set(createdWords);
    const used =
      (createdWords.length &&
        (await db.attempts.where('vocabularyId').anyOf(createdWords).count())) ||
      // Any saved session, ended ones included: its questions may name the word without an answer.
      (createdWords.length &&
        (await db.sessions
          .filter((s) =>
            s.questions.some((q) =>
              [...q.targets, ...q.choices, ...(q.example?.vocabularyIds ?? [])].some((ref) =>
                // An automatic sentence choice names its word as `word:<id>`.
                created.has((typeof ref === 'string' ? ref : ref.id).replace(/^word:/, '')),
              ),
            ),
          )
          .count())) ||
      (createdPacks.length && (await db.packLearning.where('packId').anyOf(createdPacks).count()));
    if (used)
      throw new Error(
        'Imported words were already practiced, so the import can’t be undone. Remove words in Vocabulary instead.',
      );
    const imported = new Set(saved.examples.map(idOf));
    const later =
      createdWords.length &&
      (await db.examples
        .filter((e) => !imported.has(e.id) && e.vocabularyIds.some((id) => created.has(id)))
        .count());
    if (later)
      throw new Error(
        'A sentence for an imported word was added after the import, so the import can’t be undone. Remove words in Vocabulary instead.',
      );
    if (createdPacks.length) {
      const others = await db.words
        .where('packIds')
        .anyOf(createdPacks)
        .filter((word) => !saved.words.some((c) => idOf(c) === word.id))
        .count();
      if (others)
        throw new Error(
          'Other words were added to the imported pack, so the import can’t be undone.',
        );
    }
    await db.examples.bulkDelete(saved.examples.flatMap((c) => (c.before ? [] : [idOf(c)])));
    await db.words.bulkDelete(createdWords);
    await db.packs.bulkDelete(createdPacks);
    for (const folder of saved.folders ?? []) {
      if (
        (await db.folders.get(folder.id))?.name === folder.name &&
        !(await db.packs.where('folderId').equals(folder.id).count())
      )
        await db.folders.delete(folder.id);
    }
    // A pack deleted since the import stays deleted.
    const packs = new Set(await db.packs.toCollection().primaryKeys());
    await db.words.bulkPut(
      saved.words.flatMap(({ before }) =>
        before ? [{ ...before, packIds: before.packIds.filter((id) => packs.has(id)) }] : [],
      ),
    );
    await db.examples.bulkPut(saved.examples.flatMap((c) => (c.before ? [c.before] : [])));
    // Drop only what the import added to a pack's order; later additions stay.
    for (const { before, after } of saved.packs) {
      const live = before && (await db.packs.get(before.id));
      if (!before || !live) continue;
      const kept = new Set(before.wordOrder);
      const added = new Set((after?.wordOrder ?? []).filter((id) => !kept.has(id)));
      const wordOrder = (live.wordOrder ?? []).filter((id) => !added.has(id));
      await db.packs.update(before.id, {
        wordOrder: wordOrder.length || before.wordOrder ? wordOrder : undefined,
      });
    }
    if (saved.receipt) await db.metadata.delete(saved.receipt);
    await refreshFutureQuestions();
    await db.undoCheckpoints.clear();
    await db.deviceState.delete(KEY);
  });
}
