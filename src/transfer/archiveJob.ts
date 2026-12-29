import type { ArchiveJob } from './archive.worker';
import type { ArchiveContents } from './archive';
export function archiveJob<T extends ArchiveJob>(
  job: T,
  signal?: AbortSignal,
): Promise<T extends { file: File } ? ArchiveContents : ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./archive.worker.ts', import.meta.url), { type: 'module' });
    const close = () => {
      signal?.removeEventListener('abort', cancel);
      worker.terminate();
    };
    const cancel = () => {
      close();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    if (signal?.aborted) return cancel();
    signal?.addEventListener('abort', cancel);
    worker.onerror = worker.onmessageerror = () => {
      close();
      reject(new Error('Could not process this archive. Try again.'));
    };
    worker.onmessage = ({ data }) => {
      close();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.postMessage(job);
  });
}
