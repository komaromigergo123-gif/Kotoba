import type { KotobaDB } from '../db/database';
import {
  mergeRows,
  observeTable,
  heldInTransaction,
  type Held,
  type View,
} from '../db/tableObserver';
import { outline, type SavedSession } from '../domain/savedSession';
import type { Session } from '../domain/models';
import { readSavedSessions } from './savedHistory';

const update = (rows: SavedSession[], ids: Set<string>, added: Session[]) =>
  mergeRows(rows, ids, added.map(outline)).rows;
const view = (db: KotobaDB): View<Session, SavedSession[]> => ({
  label: 'sessions-query',
  build: (rows) => rows.map(outline),
  update,
  saved: {
    tables: [db.sessionIndex, db.derivedState],
    read: () => readSavedSessions(db),
    valid: async (rows) => (await db.sessions.count()) === rows.length,
  },
});

/** Every session as the pages keep it: ongoing ones whole, ended ones as outlines (v0.17.7). */
export const observeSessions = (
  db: KotobaDB,
  publish: (rows: SavedSession[], seq: number, from?: Held<SavedSession[]>) => void,
  fail: (error: unknown) => void,
) => observeTable<Session, SavedSession[]>(db.sessions, view(db), publish, fail);

/** The same rows as the current transaction sees them. */
export const sessionsInTransaction = (db: KotobaDB) =>
  heldInTransaction<Session, SavedSession[]>(db.sessions, { update }, () =>
    db.sessions.toArray().then((rows) => rows.map(outline)),
  );
