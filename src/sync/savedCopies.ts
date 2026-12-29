import { prepareFullBackup, serializeBackup } from '../backup/capacity';
import { download } from '../transfer/download';
import { readSyncState } from './engine';
import { recoveryCopies, type RecoveryCopy } from './recovery';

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
// Never offer a subset of history as a restorable backup.
export function recoveryFile(copy: Pick<RecoveryCopy, 'partial' | 'snapshot' | 'key'>) {
  if (!copy.partial) return { name: `kotoba-backup-${copy.key}.json`, data: copy.snapshot };
  const { format: _format, version: _version, ...records } = copy.snapshot;
  return {
    name: `kotoba-changes-${copy.key}.json`,
    data: { format: 'kotoba-sync-extract', version: 1, records },
  };
}
export const copyDescription = (copy: Pick<RecoveryCopy, 'label'>) =>
  copyDescriptions[copy.label] ?? 'Saved automatically before sync';

/**
 * Offers each copy as a compact file under the shared local backup limit (A32). One oversized
 * copy is reported without preventing the others; nothing is removed.
 */
export async function downloadRecoveryCopies(owner: string | undefined, only?: RecoveryCopy[]) {
  const failures: string[] = [];
  const offer = (value: () => unknown, name: string) => {
    try {
      download(serializeBackup(value()), name, 'application/json');
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  };
  if (!only) {
    const current = (await prepareFullBackup()).backup;
    offer(() => current, 'kotoba-backup-current.json');
  }
  for (const copy of only ?? (owner ? await recoveryCopies(owner) : [])) {
    const file = recoveryFile(copy);
    offer(() => file.data, file.name);
  }
  // Builds before v0.14.0 held the conflicting remote library in the state.
  const conflict = only ? undefined : (await readSyncState())?.conflict?.snapshot;
  if (conflict) offer(() => conflict, 'kotoba-backup-remote-conflict.json');
  if (failures.length) throw new Error(failures.join(' '));
}
