import type { Pack, PackFolder } from './models';

export const unfiledName = 'Unfiled packs';
type NamedPack = Pick<Pack, 'id' | 'name' | 'folderId'>;

/** A pack's folder path, such as “Course/Basics”; packs without a folder use Unfiled packs. */
export const packPath = (pack: NamedPack, folders: readonly PackFolder[]) =>
  `${folders.find((folder) => folder.id === pack.folderId)?.name ?? unfiledName}/${pack.name}`;

/**
 * Pack names for a selection (v0.17.0): packs may share a name, so a name used more than once is
 * shown with its folder, and packs that also share the folder are numbered.
 */
export function packLabels(packs: readonly NamedPack[], folders: readonly PackFolder[]) {
  const count = (values: string[]) => {
    const totals = new Map<string, number>();
    for (const value of values) totals.set(value, (totals.get(value) ?? 0) + 1);
    return totals;
  };
  const names = count(packs.map((pack) => pack.name));
  const paths = count(packs.map((pack) => packPath(pack, folders)));
  const seen = new Map<string, number>();
  return new Map(
    packs.map((pack) => {
      if (names.get(pack.name) === 1) return [pack.id, pack.name];
      const path = packPath(pack, folders);
      const label = path.replace('/', ' / ');
      if (paths.get(path) === 1) return [pack.id, label];
      const number = (seen.get(path) ?? 0) + 1;
      seen.set(path, number);
      return [pack.id, `${label} (${number})`];
    }),
  );
}
