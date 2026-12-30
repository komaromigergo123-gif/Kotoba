import { recordPackUnlocks } from '../guided/progression';
import { forgetExclusions } from '../vocabulary/exclusionRows';
import { CREDIT_PREFIX, parseCredits } from '../progression/credit';
import { forgetDismissals } from '../progression/dismissals';
import { discardLegacyWordFields } from '../domain/legacyVocabulary';
import { undoGuard } from '../practice/undo';
import { refreshFutureQuestions } from '../practice/editing';
import { upgradeSyncBase } from '../sync/snapshot';
import Dexie, { type Table } from 'dexie';
import { trackLocalChanges } from './changes';
import { isDeviceTable, logChanges, type ChangeEntry } from './changeLog';
import { journalSessions } from './sessionJournal';
import { packSnapshots } from './snapshots';
import { refuseOutdatedWrites } from './writer';
import type { DerivedState, SessionHistoryRow, WordHistoryRow } from '../analytics/savedHistory';
import { reconcileHistoricalReviews } from '../guided/reconcile';
import type { PackLearning } from '../guided/models';
import type { UndoCheckpoint, Correction } from '../practice/undoModels';
import type { StudyTime } from '../study/ledger';
import {
  defaultSettings,
  now,
  configSchema,
  type Word,
  type Pack,
  type PackFolder,
  type Example,
  type Session,
  type Attempt,
  type Settings,
} from '../domain/models';
export type StagedRows = { n?: number; id: string; table: string; at: number; rows: unknown[] };
export class KotobaDB extends Dexie {
  words!: Table<Word, string>;
  folders!: Table<PackFolder, string>;
  packs!: Table<Pack, string>;
  examples!: Table<Example, string>;
  sessions!: Table<Session, string>;
  attempts!: Table<Attempt, string>;
  settings!: Table<Settings, string>;
  metadata!: Table<{ key: string; value: string }, string>;
  packLearning!: Table<PackLearning, string>;
  undoCheckpoints!: Table<UndoCheckpoint, string>;
  corrections!: Table<Correction, string>;
  studyTime!: Table<StudyTime, string>;
  deviceState!: Table<{ key: string; value: unknown }, string>;
  /** The rows the account last acknowledged, by `table/id`, as canonical text (v0.17.7). */
  syncRows!: Table<{ key: string; text: string }, string>;
  /** Which rows changed, in order (v0.17.7); see `changeLog.ts`. */
  changeLog!: Table<ChangeEntry, number>;
  /** Derived from attempts and sessions and rebuilt from them at any time (v0.17.7). */
  wordHistory!: Table<WordHistoryRow, string>;
  sessionHistory!: Table<SessionHistoryRow, string>;
  sessionIndex!: Table<{ id: string; session: string }, string>;
  derivedState!: Table<DerivedState, string>;
  /** Checked rows of a backup file that is being restored (v0.18.0); see `restore.ts`. */
  staging!: Table<StagedRows, number>;
  /** The tables a backup and synchronization carry: every table but this device's own. */
  get portable() {
    return this.tables.filter((table) => !isDeviceTable(table.name));
  }
  /**
   * Every table of the learning library (v0.17.6) and its change log. Study writes lock only
   * these, so an answer never waits for the multi-megabyte records synchronization and backups
   * keep in `deviceState`, or for the saved history being brought up to date.
   */
  get library() {
    return [...this.portable, this.table('changeLog')];
  }
  constructor(name = 'kotoba') {
    super(name);
    this.version(1).stores({
      words: 'id,japanese,*packIds,*tags,archived',
      packs: 'id,name',
      examples: 'id,*vocabularyIds',
      sessions: 'id,status,startedAt',
      attempts: 'id,sessionId,vocabularyId,timestamp',
      settings: 'id',
      metadata: 'key',
    });
    this.version(2)
      .stores({
        attempts:
          'id,sessionId,vocabularyId,timestamp,[vocabularyId+sessionId],[sessionId+questionId+vocabularyId]',
      })
      .upgrade(async (tx) => {
        await tx
          .table('settings')
          .toCollection()
          .modify((s) => {
            s.config = configSchema.parse(s.config);
          });
        // Question/answer snapshots and historical outcomes remain immutable.
      });
    this.version(3)
      .stores({})
      .upgrade(async (tx) => {
        await tx
          .table('settings')
          .toCollection()
          .modify((s) => {
            s.readingDisplay ??= 'introductions';
            s.furigana = false;
            s.config = {
              ...configSchema.parse(s.config),
              furigana: false,
              readingDisplay: s.config.readingDisplay ?? 'introductions',
            };
            s.kanaInput ??= { production: true, reading: true, completion: true };
          });
      });
    this.version(4).stores({ packLearning: 'packId' });
    this.version(5).stores({ undoCheckpoints: 'scope', corrections: 'id', deviceState: 'key' });
    this.version(6)
      .stores({})
      .upgrade(async (tx) => {
        const sessions: Session[] = await tx.table('sessions').toArray();
        const reconciled = reconcileHistoricalReviews(
          sessions,
          await tx.table('packLearning').toArray(),
        );
        await tx.table('sessions').bulkPut(reconciled.filter((s, i) => s !== sessions[i]));
      });
    // A schema barrier closes older same-origin tabs before optional v0.6 fields
    // can be edited by a parser that does not preserve them. No records change.
    this.version(7).stores({});
    this.version(8).stores({});
    this.version(9).stores({});
    this.version(10).stores({ folders: 'id', packs: 'id,name,folderId' });
    // Older clients cannot render saved word-building questions.
    this.version(11).stores({});
    this.version(12).stores({ studyTime: 'id,sessionId,groupId,packId,day' });
    this.version(13)
      .stores({})
      .upgrade(async (tx) => {
        const words = tx.table<Word>('words');
        const packs = await tx.table<Pack>('packs').toArray();
        const examples = await tx.table<Example>('examples').toArray();
        const original = await words.toArray();
        const clean = original.map(discardLegacyWordFields);
        const changed = clean.filter((word, index) => word !== original[index]);
        if (changed.length) {
          const previous = undoGuard(original, packs, examples);
          const current = undoGuard(clean, packs, examples);
          await words.bulkPut(changed);
          await tx
            .table<UndoCheckpoint>('undoCheckpoints')
            .toCollection()
            .modify((checkpoint) => {
              if (checkpoint.guard === previous) checkpoint.guard = current;
            });
        }
        await tx
          .table('deviceState')
          .where('key')
          .equals('sync-state')
          .modify((row) => {
            if (typeof row.value?.base === 'string')
              row.value.base = upgradeSyncBase(row.value.base);
          });
      });
    // Writer barrier for portable format 13 (study-time generations, A37). No data is rewritten;
    // older installed builds cannot open a database another tab or update has upgraded.
    this.version(14).stores({});
    // The change log and the records derived from the history (v0.17.7). Nothing portable is
    // rewritten. The version also keeps older tabs, which would write without logging, read-only.
    this.version(15).stores({
      changeLog: '++seq',
      wordHistory: 'id',
      sessionHistory: 'id',
      sessionIndex: 'id',
      derivedState: 'key',
      syncRows: 'key',
    });
    // Backups are restored from checked rows staged on the device, and an active session is kept
    // as a journal, and finished ones share their words and sentences (v0.18.0). No row changes
    // here; the version keeps older tabs, which could not read such rows, from opening it.
    this.version(16).stores({
      staging: '++n,id',
      sessionJournal: '[id+n]',
      sessionSnapshots: 'key',
      syncSnapshots: 'key',
    });
    // Every connection logs, so no write of this release can escape the log.
    logChanges(this);
    journalSessions(this);
    packSnapshots(this);
  }
}
export const db = new KotobaDB();
trackLocalChanges(db, Dexie);
refuseOutdatedWrites(db);
export async function initialize() {
  // Idempotent repair also applies to v7 installations, without a schema migration.
  await db.transaction('rw', [db.sessions, db.packLearning], async () => {
    // Historical reconciliation can only abandon an active session.
    const sessions = await db.sessions.where('status').equals('active').toArray();
    if (!sessions.length) return;
    const repaired = reconcileHistoricalReviews(sessions, await db.packLearning.toArray());
    const changed = repaired.filter((s, i) => s !== sessions[i]);
    if (changed.length) await db.sessions.bulkPut(changed);
  });
  await db.transaction('rw', [db.settings, db.metadata], async () => {
    if (!(await db.settings.get('user'))) await db.settings.put(defaultSettings);
    if (!(await db.metadata.get('created')))
      await db.metadata.put({ key: 'created', value: now() });
  });
}
export async function saveWord(word: Word, original?: Word) {
  await db.transaction('rw', db.library, async () => {
    const current = await db.words.get(word.id);
    if (original && current?.updatedAt !== original.updatedAt)
      throw new Error('This word changed elsewhere. Close and reopen the editor before saving.');
    const packIds = [...new Set([...(current?.packIds ?? []), ...word.packIds])];
    await recordPackUnlocks(packIds);
    await db.words.put({
      ...word,
      ...(current
        ? {
            familiarity: current.familiarity,
            manuallyDifficult: current.manuallyDifficult,
            difficultyRecovery: current.difficultyRecovery,
          }
        : {}),
      updatedAt: now(),
    });
    await recordPackUnlocks(packIds);
    // Unanswered questions of a running session follow the edit (v0.17.0, 33A).
    if (current) await refreshFutureQuestions();
  });
}
export async function setFamiliarity(ids: string[], familiarity: Word['familiarity']) {
  await db.transaction('rw', db.words, async () => {
    await db.words.where('id').anyOf(ids).modify({ familiarity, updatedAt: now() });
  });
}
export async function deleteWord(id: string) {
  await deleteWords([id]);
}
export async function archiveWords(ids: string[], archived = true) {
  await db.transaction('rw', db.library, async () => {
    const packIds = [
      ...new Set((await db.words.bulkGet(ids)).flatMap((word) => word?.packIds ?? [])),
    ];
    await recordPackUnlocks(packIds);
    await db.words.where('id').anyOf(ids).modify({ archived, updatedAt: now() });
    await recordPackUnlocks(packIds);
    if (archived) await refreshFutureQuestions();
  });
}
export async function deleteWords(ids: string[]) {
  await db.transaction('rw', db.library, async () => {
    const removedWords = (await db.words.bulkGet(ids)).flatMap((word) => (word ? [word] : []));
    const deleted = new Set(removedWords.map((word) => word.id));
    if (!deleted.size) return;
    const packIds = [...new Set(removedWords.flatMap((word) => word.packIds))];
    await recordPackUnlocks(packIds);
    await db.undoCheckpoints.clear();
    for (const example of await db.examples.toArray()) {
      if (example.targetVocabularyId && deleted.has(example.targetVocabularyId)) {
        await db.examples.delete(example.id);
      } else if (example.vocabularyIds.some((id) => deleted.has(id))) {
        const vocabularyIds = example.vocabularyIds.filter((id) => !deleted.has(id));
        if (!vocabularyIds.length) await db.examples.delete(example.id);
        else await db.examples.update(example.id, { vocabularyIds });
      }
    }
    for (const session of await db.sessions.toArray()) {
      const historicalIds = session.questions.flatMap((q) => [
        ...q.targets.map((w) => w.id),
        ...q.choices.map((c) => c.id),
        ...(q.example?.vocabularyIds ?? []),
      ]);
      const removed = [...new Set(historicalIds.filter((id) => deleted.has(id)))];
      const affected = removed.length || session.config.wordIds?.some((id) => deleted.has(id));
      if (!affected) continue;
      await db.sessions.update(session.id, {
        deletedVocabularyIds: [...new Set([...(session.deletedVocabularyIds ?? []), ...removed])],
        ...(session.status === 'active'
          ? {
              status: 'abandoned' as const,
              endedAt: now(),
              revision: (session.revision ?? 0) + 1,
            }
          : {}),
      });
    }
    // Attempts and immutable question/example snapshots remain historical evidence.
    for (const learning of await db.packLearning.toArray()) {
      const removed = learning.groups.flatMap((g) => g.wordIds).filter((id) => deleted.has(id));
      if (removed.length)
        await db.packLearning.update(learning.packId, {
          deletedVocabularyIds: [...new Set([...learning.deletedVocabularyIds, ...removed])],
        });
    }
    await db.words.bulkDelete([...deleted]);
    await forgetExclusions(db.metadata, (row) => deleted.has(row.wordId));
    await forgetDismissals(db.metadata, deleted);
    // Familiarity credit of a deleted word has nothing left to apply to (D39).
    await db.metadata
      .where('key')
      .startsWith(CREDIT_PREFIX)
      .filter((row) => [...parseCredits([row])].some((id) => deleted.has(id)))
      .delete();
    await recordPackUnlocks(packIds);
  });
}
export async function deletePack(id: string) {
  await db.transaction(
    'rw',
    [db.packs, db.words, db.sessions, db.packLearning, db.undoCheckpoints, db.metadata],
    async () => {
      await db.undoCheckpoints.clear();
      await db.packs.delete(id);
      // Excluded words return to library-wide practice like the pack's other former members.
      await forgetExclusions(db.metadata, (row) => row.packId === id);
      await db.packLearning.update(id, { packDeleted: true });
      await db.sessions
        .where('status')
        .equals('active')
        .filter(
          (s) =>
            s.guided?.packId === id ||
            s.officialExam?.packId === id ||
            (!!(s.config.packActivity || s.config.preparation) && s.config.packIds[0] === id),
        )
        .modify((s) => {
          s.status = 'abandoned';
          s.endedAt = now();
          s.revision = (s.revision ?? 0) + 1;
        });
      const words = await db.words.where('packIds').equals(id).toArray();
      await db.words.bulkPut(
        words.map((w) => ({ ...w, packIds: w.packIds.filter((p) => p !== id), updatedAt: now() })),
      );
    },
  );
}
