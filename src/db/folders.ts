import { db } from './database';
import { packFolderSchema, uid } from '../domain/models';
import { guardStands, readUndoGuard } from '../practice/undo';
import type { UndoCheckpoint } from '../practice/undoModels';

export async function saveFolder(name: string, id: string = uid()) {
  await db.folders.put(packFolderSchema.parse({ id, name }));
}

const assignmentTables = [db.packs, db.folders, db.words, db.examples, db.undoCheckpoints];

// Folder assignment changes neither the answered question nor the pack's study content.
async function updateAssignment(change: () => Promise<void>) {
  await db.transaction('rw', assignmentTables, async () => {
    const valid: UndoCheckpoint[] = [];
    for (const checkpoint of await db.undoCheckpoints.toArray())
      if (await guardStands(checkpoint.guard)) valid.push(checkpoint);
    await change();
    if (!valid.length) return;
    const guard = await readUndoGuard();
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
