import type { ArchiveContents } from './archive';
import { archiveJob } from './archiveJob';
import { db } from '../db/database';
import { allRows } from '../db/tableObserver';
import { saveFolder } from '../db/folders';
import { uid } from '../domain/models';
import { detectFile } from './detectImport';
import { importSummary } from './duplicates';
import { previewSpreadsheet, commitImport, refreshPreview, type Preview } from './files';
import { MAX_IMPORT_BYTES } from './limits';
import { listEntries, mappingProblem, type WordList } from './plainList';
import { packIdentity } from './packFormat';
import {
  reviewPack,
  reviewPackInSlices,
  packFromSpreadsheet,
  importPackWithReceipt,
  type PackPreview,
} from './packImport';

export type Source = { file: File; path: string };
export type BatchItem = Source & {
  selected: boolean;
  archive?: Omit<ArchiveContents, 'vocabulary'>;
  error?: string;
  list?: WordList;
  sheet?: Preview;
  updateLibrary?: boolean;
  approved?: boolean;
  reviewed?: PackPreview[];
  packs: PackPreview[];
  duplicate?: string;
};
export type Destination = {
  keepFolders?: boolean;
  folderId?: string;
  newFolder?: string;
  packId?: string;
};
export async function droppedFiles(data: DataTransfer): Promise<Source[]> {
  const entries = Array.from(data.items, (item) => item.webkitGetAsEntry?.());
  const fallback = Array.from(data.files, (file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
  if (!entries.length || entries.some((e) => !e)) return fallback;
  const result: Source[] = [];
  async function visit(entry: FileSystemEntry) {
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) =>
        (entry as FileSystemFileEntry).file(ok, fail),
      );
      result.push({ file, path: entry.fullPath.replace(/^\//, '') });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      while (true) {
        const children = await new Promise<FileSystemEntry[]>((ok, fail) =>
          reader.readEntries(ok, fail),
        );
        if (!children.length) break;
        for (const child of children) await visit(child);
      }
    }
  }
  for (const entry of entries) if (entry) await visit(entry);
  return result;
}

export async function preflight(sources: Source[], library = false, signal?: AbortSignal) {
  const [words, examples] = await db.transaction('r', db.library, () =>
    Promise.all([allRows(db.words), allRows(db.examples)]),
  );
  const seen = new Map<string, string>();
  const items: BatchItem[] = [];
  for (const source of sources) {
    const item: BatchItem = { ...source, selected: false, packs: [] };
    items.push(item);
    try {
      const { file } = source;
      if (/\.zip$/i.test(file.name)) {
        const { vocabulary, ...archive } =
          typeof Worker === 'undefined'
            ? await (await import('./archive')).readArchive(file)
            : await archiveJob({ file }, signal);
        item.archive = archive;
        item.packs = [
          await reviewPackInSlices(
            { name: 'Archive vocabulary', vocabulary, separateEntries: true },
            words,
            examples,
            signal,
          ),
        ];
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        const key = Array.from(new Uint8Array(digest)).join('.');
        item.duplicate = seen.get(key);
        if (!item.duplicate) seen.set(key, source.path);
        item.selected = !item.duplicate && !batchProblem(item);
        continue;
      }
      if (file.size > MAX_IMPORT_BYTES) throw new Error('Over the 10 MB limit.');
      const detected = await detectFile(file);
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const key = Array.from(new Uint8Array(digest)).join('.');
      item.duplicate = seen.get(key);
      if (!item.duplicate) seen.set(key, source.path);
      if (detected.kind === 'spreadsheet') {
        const sheet = await previewSpreadsheet(detected.source);
        const names = new Set(
          sheet.rows.flatMap((row) => (row.packNames.length ? row.packNames : [detected.name])),
        );
        if (sheet.errors.length) throw new Error(sheet.errors.join(' '));
        item.sheet = sheet;
        item.updateLibrary = !names.size || (library && !item.path.includes('/'));
        for (const name of names) {
          const rows = sheet.rows.filter((r) =>
            r.packNames.length ? r.packNames.includes(name) : name === detected.name,
          );
          item.packs.push(await packFromSpreadsheet({ ...sheet, rows }, name));
        }
      } else {
        if (detected.kind === 'list') item.list = detected.list;
        const pack =
          detected.kind === 'list'
            ? { name: detected.name, vocabulary: listEntries(detected.list, words) }
            : detected.kind === 'pack'
              ? detected.pack
              : detected;
        item.packs = [await reviewPackInSlices(pack, words, examples, signal)];
      }
      item.selected = !item.duplicate && !batchProblem(item);
    } catch (e) {
      item.error = e instanceof Error ? e.message : 'Cannot read this file.';
    }
  }
  return items;
}
export function batchProblem(item: BatchItem) {
  if (item.error) return item.error;
  if (item.updateLibrary && item.sheet) {
    const summary = importSummary(item.sheet);
    if (
      summary.invalid ||
      summary.unresolved ||
      item.sheet.sharedPackNames.some(({ name }) => !item.sheet!.packChoices[name]) ||
      (!item.approved && (summary.overwrite || item.sheet.examples.length))
    )
      return 'Review these changes before importing.';
    if (!summary.overwrite && !summary.new && !item.sheet.examples.length)
      return 'No changes selected.';
    return;
  }
  if (item.list && mappingProblem(item.list)) return mappingProblem(item.list);
  for (const pack of item.packs) {
    if (!pack.name.trim() || (!pack.rows.length && !item.archive))
      return 'A pack needs a name and at least one word.';
    if (item.reviewed?.includes(pack)) continue;
    const problem = pack.rows.find(
      (row) => row.status === 'invalid' || row.action === 'skip' || row.withinFile,
    );
    if (problem) return problem.note || 'Review word choices before importing.';
  }
}
export function sharedWords(items: BatchItem[]) {
  const byKey = new Map<string, Set<BatchItem>>();
  for (const item of items)
    for (const pack of item.packs)
      for (const row of pack.rows) {
        if (!row.entry) continue;
        const key = packIdentity(row.entry);
        const owners = byKey.get(key) ?? new Set();
        owners.add(item);
        byKey.set(key, owners);
      }
  return byKey;
}
export async function importBatch(items: BatchItem[], destination: Destination) {
  const folderId = destination.newFolder ? uid() : destination.folderId;
  const results: string[] = [];
  let created = false;
  const added = new Set<string>();
  for (const item of items) {
    if (!item.selected || item.duplicate || batchProblem(item)) {
      results.push('Skipped');
      continue;
    }
    try {
      if (item.updateLibrary && item.sheet) {
        const preview = item.sheet;
        await db.transaction('rw', db.tables, async () => {
          // New matches since preflight must not turn a create into a silent duplicate.
          const check = await refreshPreview(preview);
          if (check.rows.some((row) => row.changed))
            throw new Error('The library changed. Review this file again.');
          await commitImport(preview);
        });
        results.push('Imported');
        continue;
      }
      const reused = await db.transaction('rw', db.tables, async () => {
        if (!created && destination.newFolder) await saveFolder(destination.newFolder, folderId);
        if (item.archive && !destination.packId) {
          return (
            await importPackWithReceipt(item.packs[0], folderId, {
              ...item.archive,
              keepFolders: destination.keepFolders ?? !folderId,
            })
          ).reused;
        }
        let reused = true;
        for (const pack of item.packs) {
          // Earlier files in this batch may have created exact matches. Re-resolve inside the write lock.
          const next = reviewPack(
            { ...pack, vocabulary: pack.rows.map((row) => row.raw) },
            await allRows(db.words),
            await allRows(db.examples),
          );
          // Retain the reviewed candidates for importPack's normal stale-library check.
          // Only a new exact match made by a preceding pack may change from create to link.
          next.rows = pack.rows.map((row, index) => {
            const live = next.rows[index];
            if (
              row.action === 'create' &&
              !row.targetId &&
              row.status === 'new' &&
              !row.excluded &&
              live.action === 'link' &&
              live.targetId &&
              added.has(live.targetId)
            )
              return live;
            return row;
          });
          const prior = new Set(next.library.map((w) => w.id));
          if (destination.packId) next.destination = { packId: destination.packId };
          const result = await importPackWithReceipt(next, folderId);
          for (const id of await db.words.toCollection().primaryKeys())
            if (!prior.has(id)) added.add(id);
          reused = reused && result.reused;
        }
        return reused;
      });
      created = true;
      results.push(reused ? 'Already imported' : 'Imported');
    } catch (e) {
      results.push('Failed · ' + (e instanceof Error ? e.message : 'Check this file.'));
    }
  }
  return results;
}
