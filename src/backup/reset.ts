import { clearEditorDrafts } from '../components/editorDrafts';
import { db, initialize } from '../db/database';
import { freshGeneration } from '../study/generation';
import { withBackupLock } from './lock';

/**
 * Deletes the library and every device record except the account binding and the copies
 * synchronization saved, which the learner removes in Saved backups. A connected device then
 * publishes the empty library as an explicit replacement (a fresh study-time generation, A37).
 */
export async function resetLibrary() {
  await withBackupLock(() =>
    db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) if (table.name !== 'deviceState') await table.clear();
      await db.deviceState.filter((row) => !row.key.startsWith('sync-')).delete();
      await db.metadata.put(freshGeneration());
    }),
  );
  // An unsaved draft of a deleted word would bring its vocabulary back.
  clearEditorDrafts();
  await initialize();
}
