import type { PackFolder } from '../domain/models';
import { unfiledName } from '../pages/packFolders';

export function FolderOptions({ folders }: { folders: PackFolder[] }) {
  return (
    <>
      <option value="">{unfiledName}</option>
      {[...folders]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((folder) => (
          <option key={folder.id} value={folder.id}>
            {folder.name}
          </option>
        ))}
    </>
  );
}
