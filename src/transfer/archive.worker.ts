import { makeArchive, readArchive } from './archive';
import type { PackExportOptions } from './packFormat';
export type ArchiveJob = { ids: string[]; options: PackExportOptions } | { file: File };
self.onmessage = async ({ data }: MessageEvent<ArchiveJob>) => {
  try {
    const result =
      'file' in data ? await readArchive(data.file) : await makeArchive(data.ids, data.options);
    self.postMessage({ result }, { transfer: result instanceof ArrayBuffer ? [result] : [] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Could not process this archive.',
    });
  }
};
