import { db } from './database';
import { packFolderSchema, uid } from '../domain/models';
import { readUndoGuard } from '../practice/undo';

export async function saveFolder(name: string, id: string = uid()) {
  await db.folders.put(packFolderSchema.parse({ id, name }));
}

const assignmentTables = [db.packs, db.folders, db.words, db.examples, db.undoCheckpoints];

// Folder assignment changes neither the answered question nor the pack's study content.
async function updateAssignment(change: () => Promise<void>) {
  await db.transaction('rw', assignmentTables, async () => {
    const checkpoints = await db.undoCheckpoints.toArray();
    const before = checkpoints.length ? await readUndoGuard() : undefined;
    await change();
    const valid = checkpoints.filter((checkpoint) => checkpoint.guard === before);
    if (!valid.length) return;
    const guard = await readUndoGuard();
    if (guard !== before)
      await db.undoCheckpoints.bulkPut(valid.map((checkpoint) => ({ ...checkpoint, guard })));
  });
}

export async function movePack(id: string, folderId?: string) {
  await updateAssignment(async () => {
    if (folderId && !(await db.folders.get(folderId))) throw new Error('This folder was removed.');
    if (!(await db.packs.update(id, { folderId }))) throw new Error('This pack was removed.');
  });
}

export async function deleteFolder(id: string) {
  await updateAssignment(async () => {
    await db.packs
      .where('folderId')
      .equals(id)
      .modify((pack) => {
        delete pack.folderId;
      });
    await db.folders.delete(id);
  });
}
