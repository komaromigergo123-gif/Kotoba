import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Upload } from 'lucide-react';
import { useApp } from '../app/context';
import { formatWhen } from '../app/when';
import { useConfirm } from '../components/ConfirmDialog';
import { readBinding } from '../sync/engine';
import { describeRestore, restoreStaged } from './rollback';
import { discardStaged, stageFile } from './restore';

/**
 * The confirmation of a full restore (v0.17.0): what the library is now and becomes, what is not
 * in the backup, what happens to the account, and the copy that makes it reversible.
 */
export function useRestore() {
  const { notify } = useApp();
  const connected = useLiveQuery(async () => !!(await readBinding()), [], false);
  const [confirm, confirmation] = useConfirm();
  async function restore(file: Blob, checked?: () => void) {
    const backup = await stageFile(file).finally(checked);
    const changes = await describeRestore(backup);
    const lost = [
      changes.lostWords && `${changes.lostWords} ${changes.lostWords === 1 ? 'word' : 'words'}`,
      changes.lostAnswers &&
        `${changes.lostAnswers} ${changes.lostAnswers === 1 ? 'answer' : 'answers'}`,
    ].filter(Boolean);
    const replaced = await confirm({
      title: 'Restore this backup?',
      message: `This backup contains ${backup.counts.words} words, ${backup.counts.sessions} sessions, and ${backup.counts.attempts} attempts.${changes.exportedAt ? ` Saved ${formatWhen(changes.exportedAt)}.` : ''}`,
      confirmLabel: 'Replace data & restore',
      destructive: true,
      children: (
        <div className="stack restore-review">
          <table>
            <thead>
              <tr>
                <td />
                <th scope="col">Now</th>
                <th scope="col">After</th>
              </tr>
            </thead>
            <tbody>
              {changes.rows.map((row) => (
                <tr key={row.label} data-less={row.after < row.before || undefined}>
                  <th scope="row">{row.label}</th>
                  <td>{row.before}</td>
                  <td>{row.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!!lost.length && (
            <p className="error">{lost.join(' and ')} on this device are not in this backup.</p>
          )}
          <p>
            {connected
              ? 'Your account’s library is replaced as well, and your other devices receive the restored one.'
              : 'Only this device changes.'}
          </p>
          {!changes.empty && (
            <p className="muted">
              Kotoba first keeps a checked copy of your current library on this device. You can go
              back to it in Manage saved backups.
            </p>
          )}
        </div>
      ),
      action: async () => {
        await restoreStaged(backup);
        notify('Backup restored.');
      },
    });
    await discardStaged(backup.id);
    return replaced;
  }
  return [restore, confirmation] as const;
}

export function RestoreBackup() {
  const { run } = useApp();
  const [restore, confirmation] = useRestore();
  const [reading, setReading] = useState(false);
  return (
    <>
      {confirmation}
      <label className="file-button">
        <Upload size={16} />
        {reading ? 'Checking backup…' : 'Restore backup'}
        <input
          aria-label="Restore backup file"
          type="file"
          accept=".json,.gz,application/json,application/gzip"
          disabled={reading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setReading(true);
            void run(async () => {
              await restore(file, () => setReading(false));
            });
          }}
        />
      </label>
    </>
  );
}
