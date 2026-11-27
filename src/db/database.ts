import Dexie, { type Table } from 'dexie';
import {
  defaultSettings,
  now,
  configSchema,
  type Word,
  type Pack,
  type Example,
  type Session,
  type Attempt,
  type Settings,
} from '../domain/models';
export class KotobaDB extends Dexie {
  words!: Table<Word, string>;
  packs!: Table<Pack, string>;
  examples!: Table<Example, string>;
  sessions!: Table<Session, string>;
  attempts!: Table<Attempt, string>;
  settings!: Table<Settings, string>;
  metadata!: Table<{ key: string; value: string }, string>;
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
  }
}
export const db = new KotobaDB();
export async function initialize() {
  await db.transaction('rw', [db.settings, db.metadata], async () => {
    if (!(await db.settings.get('user'))) await db.settings.put(defaultSettings);
    if (!(await db.metadata.get('created')))
      await db.metadata.put({ key: 'created', value: now() });
  });
}
export async function saveWord(word: Word) {
  await db.words.put({ ...word, updatedAt: now() });
}
export async function deleteWord(id: string) {
  await db.transaction('rw', [db.words, db.attempts, db.sessions, db.examples], async () => {
    const referenced =
      (await db.attempts.where('vocabularyId').equals(id).count()) ||
      (await db.sessions.toArray()).some((s) =>
        s.questions.some((q) => q.targets.some((w) => w.id === id)),
      ) ||
      (await db.examples.where('vocabularyIds').equals(id).count());
    if (referenced) await db.words.update(id, { archived: true, updatedAt: now() });
    else await db.words.delete(id);
  });
}
export async function deletePack(id: string) {
  await db.transaction('rw', [db.packs, db.words], async () => {
    await db.packs.delete(id);
    const words = await db.words.where('packIds').equals(id).toArray();
    await db.words.bulkPut(
      words.map((w) => ({ ...w, packIds: w.packIds.filter((p) => p !== id), updatedAt: now() })),
    );
  });
}
