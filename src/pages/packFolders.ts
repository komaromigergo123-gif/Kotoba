import type { Pack, PackFolder, Word } from '../domain/models';

export { unfiledName } from '../domain/packLabels';
export const folderHref = (id?: string) =>
  id ? `/packs/folders/${encodeURIComponent(id)}` : '/packs/folders';

export function folderSummaries(
  folders: PackFolder[],
  packs: Pack[],
  words: Pick<Word, 'id' | 'archived' | 'packIds'>[],
) {
  const summaries = new Map(
    [undefined, ...folders.map((folder) => folder.id)].map((id) => [
      id,
      { packs: 0, words: new Set<string>() },
    ]),
  );
  const assignments = new Map(packs.map((pack) => [pack.id, pack.folderId]));
  for (const pack of packs) (summaries.get(pack.folderId) ?? summaries.get(undefined)!).packs++;
  for (const word of words) {
    if (word.archived) continue;
    for (const id of word.packIds) {
      if (!assignments.has(id)) continue;
      (summaries.get(assignments.get(id)) ?? summaries.get(undefined)!).words.add(word.id);
    }
  }
  return summaries;
}
