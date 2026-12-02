import { db } from './database';
import { packFolderSchema, uid } from '../domain/models';

export async function saveFolder(name: string, id: string = uid()) {
  await db.folders.put(packFolderSchema.parse({ id, name }));
}

export async function movePack(id: string, folderId?: string) {
  await db.transaction('rw', [db.packs, db.folders], async () => {
    if (folderId && !(await db.folders.get(folderId))) throw new Error('This folder was removed.');
    await db.packs.update(id, { folderId });
  });
}

export async function deleteFolder(id: string) {
  await db.transaction('rw', [db.packs, db.folders], async () => {
    await db.packs
      .where('folderId')
      .equals(id)
      .modify((pack) => {
        delete pack.folderId;
      });
    await db.folders.delete(id);
  });
}
