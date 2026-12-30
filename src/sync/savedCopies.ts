import { packLibrary, packObject } from '../backup/archive';
import { packedFile, packJson } from '../backup/packed';
import { download } from '../transfer/download';
import { readSyncState } from './engine';
import { recoveryCopies, recoverySnapshot, type RecoveryCopy } from './recovery';

/**
 * Learner-facing names of the copies synchronization saves (v0.16.6: “saved backups”, not
 * recovery copies). The internal labels and storage are unchanged.
 */
const copyLabels: Record<string, string> = {
  migration: 'Before connecting this device',
  'local-conflict': 'This device’s version',
  'remote-conflict': 'Account version',
  'local-merge': 'This device before combining',
  'remote-merge': 'Account before combining',
};
const copyDescriptions: Record<string, string> = {
  migration: 'This device’s library, saved before it first synchronized',
  'local-conflict': 'Saved when this device and the account had different versions',
  'remote-conflict': 'Saved when this device and the account had different versions',
  'local-merge': 'Saved before changes from two devices were combined',
  'remote-merge': 'Saved before changes from two devices were combined',
};
export const copyLabel = (copy: Pick<RecoveryCopy, 'label' | 'partial'>) =>
  (copyLabels[copy.label] ?? 'Saved library') +
  (copy.partial ? ' · Partial history, for review only' : '');
/** One copy as a file. A subset of history is never offered as a restorable backup. */
export async function recoveryFile(copy: Pick<RecoveryCopy, 'partial' | 'key'>) {
  const stored = await recoverySnapshot(copy.key);
  if (!stored) throw new Error('This saved backup is no longer on this device.');
  if (!copy.partial) {
    const { file, compressed } = await packObject(stored);
    return { name: `kotoba-backup-${copy.key}.json${compressed ? '.gz' : ''}`, file };
  }
  const { format: _format, version: _version, ...records } = stored;
  const packed = await packJson({ format: 'kotoba-sync-extract', version: 1, records });
  return {
    name: `kotoba-changes-${copy.key}.json${packed.gzip ? '.gz' : ''}`,
    file: packedFile(packed),
  };
}
export const copyDescription = (copy: Pick<RecoveryCopy, 'label'>) =>
  copyDescriptions[copy.label] ?? 'Saved automatically before sync';

/**
 * Offers each copy as a compressed file (A32, v0.18.0). A copy that cannot be written is reported
 * without preventing the others; nothing is removed.
 */
export async function downloadRecoveryCopies(owner: string | undefined, only?: RecoveryCopy[]) {
  const failures: string[] = [];
  const offer = async (create: () => Promise<{ name: string; file: Blob }>) => {
    try {
      const { name, file } = await create();
      download(file, name, file.type);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  };
  const named = (name: string, { file, compressed }: { file: Blob; compressed: boolean }) => ({
    name: `${name}.json${compressed ? '.gz' : ''}`,
    file,
  });
  if (!only) await offer(async () => named('kotoba-backup-current', await packLibrary()));
  for (const copy of only ?? (owner ? await recoveryCopies(owner) : []))
    await offer(() => recoveryFile(copy));
  // Builds before v0.14.0 held the conflicting remote library in the state.
  const conflict = only ? undefined : (await readSyncState())?.conflict?.snapshot;
  if (conflict)
    await offer(async () => named('kotoba-backup-remote-conflict', await packObject(conflict)));
  if (failures.length) throw new Error(failures.join(' '));
}
