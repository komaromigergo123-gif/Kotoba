import { useSyncExternalStore } from 'react';
import type { Pack, PackFolder, Word } from '../domain/models';

const preference = 'kotoba.packFolder';
const changed = 'kotoba:pack-folder';
export { unfiledName } from '../domain/packLabels';
export const folderHref = (id?: string) =>
  id ? `/packs/folders/${encodeURIComponent(id)}` : '/packs/folders';

export function rememberPacks(href: string) {
  try {
    if (localStorage.getItem(preference) === href) return;
    localStorage.setItem(preference, href);
    window.dispatchEvent(new Event(changed));
  } catch {
    // The URL remains usable when device preferences are unavailable.
  }
}

function rememberedPacks() {
  try {
    const href = localStorage.getItem(preference);
    if (href && /^\/packs\/folders(?:\/[^/?#]+)?$/.test(href)) return href;
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return '/packs';
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useRememberedPacks() {
  return useSyncExternalStore(subscribe, rememberedPacks);
}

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
