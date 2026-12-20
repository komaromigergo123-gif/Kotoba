import { useEffect, useState } from 'react';
import { Button, Dialog } from '../components/ui';
import { createBackup } from '../backup/snapshot';
import { prepareFullBackup, serializeBackup } from '../backup/capacity';
import { download } from '../transfer/download';
import { readSyncState } from './engine';
import { content } from './snapshot';
import {
  MAX_RECOVERY_COPIES,
  recoveryCopies,
  recoveryReview,
  removeRecovery,
  type RecoveryCopy,
} from './recovery';

type Reviewed = Awaited<ReturnType<typeof recoveryReview>>[number];
const megabytes = (bytes: number) => `${(bytes / 2 ** 20).toFixed(1)} MB`;
const copyLabels: Record<string, string> = {
  migration: 'This device’s library before connecting',
  'local-conflict': 'This device’s library',
  'remote-conflict': 'Account library',
};
export const copyLabel = (copy: Pick<RecoveryCopy, 'label'>) =>
  copyLabels[copy.label] ?? 'Library copy';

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
  for (const copy of only ?? (owner ? await recoveryCopies(owner) : []))
    offer(() => copy.snapshot, `kotoba-backup-${copy.key}.json`);
  // Builds before v0.14.0 held the conflicting remote library in the state.
  const conflict = only ? undefined : (await readSyncState())?.conflict?.snapshot;
  if (conflict) offer(() => conflict, 'kotoba-backup-remote-conflict.json');
  if (failures.length) throw new Error(failures.join(' '));
}

/**
 * Guided recovery-space cleanup (v0.16.5). Explains what is stored, lets the learner download
 * copies and choose exactly which to remove, never offers the latest pair or a copy an open
 * conflict needs, and changes neither this device's library nor the account. After a removal
 * the caller retries synchronization.
 */
export function RecoveryCleanup({
  owner,
  open,
  onClose,
  onFreed,
}: {
  owner: string;
  open: boolean;
  onClose: () => void;
  onFreed: (removed: number) => void;
}) {
  const [copies, setCopies] = useState<Reviewed[]>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let current = true;
    setCopies(undefined);
    setError('');
    setDownloaded(new Set());
    void (async () => {
      const [local, state] = await Promise.all([createBackup(), readSyncState()]);
      const reviewed = await recoveryReview(
        owner,
        content(local),
        state?.owner === owner && !state.conflict ? state.base : undefined,
      );
      if (!current) return;
      setCopies(reviewed);
      // Copies identical to the synchronized library on this device start selected.
      setSelected(new Set(reviewed.filter((c) => !c.kept && c.synchronized).map((c) => c.key)));
    })().catch((e: unknown) => {
      if (current) setError(e instanceof Error ? e.message : 'Recovery copies could not be read.');
    });
    return () => {
      current = false;
    };
  }, [open, owner]);
  const chosen = copies?.filter((copy) => selected.has(copy.key)) ?? [];
  const unsaved = chosen.filter((copy) => !copy.synchronized && !downloaded.has(copy.key));
  const total = copies?.reduce((sum, copy) => sum + copy.bytes, 0) ?? 0;
  async function step(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Nothing was removed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Free up recovery space"
      className="recovery-cleanup"
      busy={busy}
    >
      <div className="stack recovery-cleanup-body">
        <p>
          Before synchronization replaces or compares your library, Kotoba saves a full copy of it
          on this device so nothing is lost. Up to {MAX_RECOVERY_COPIES} copies or 256 MB fit.
        </p>
        {!copies ? (
          !error && <p role="status">Reading recovery copies…</p>
        ) : (
          <>
            <p className="muted">
              {copies.length} {copies.length === 1 ? 'copy' : 'copies'} · {megabytes(total)}.
              Removing copies changes neither your current library nor the account.
            </p>
            <ul className="recovery-list">
              {copies.map((copy) => (
                <li key={copy.key}>
                  <label className={copy.kept ? 'recovery-kept' : undefined}>
                    <input
                      type="checkbox"
                      disabled={copy.kept || busy}
                      checked={selected.has(copy.key)}
                      onChange={(event) => {
                        const next = new Set(selected);
                        if (event.target.checked) next.add(copy.key);
                        else next.delete(copy.key);
                        setSelected(next);
                      }}
                    />
                    <span>
                      <strong>{copyLabel(copy)}</strong>
                      <small>
                        {copy.savedAt ? new Date(copy.savedAt).toLocaleString() : 'Earlier copy'} ·{' '}
                        {megabytes(copy.bytes)}
                      </small>
                      <small className="muted">
                        {copy.kept
                          ? 'Kept: the latest copy, or needed by an open decision'
                          : copy.synchronized
                            ? 'Same as your synchronized library'
                            : downloaded.has(copy.key)
                              ? 'Downloaded'
                              : 'A version that may exist only here'}
                      </small>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {!!unsaved.length && (
              <p className="muted">
                Download the selected copies first if you may need these versions later.
              </p>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="dialog-actions">
        <Button
          variant="secondary"
          disabled={busy || !chosen.length}
          onClick={() =>
            void step(async () => {
              await downloadRecoveryCopies(owner, chosen);
              setDownloaded(new Set([...downloaded, ...chosen.map((copy) => copy.key)]));
            })
          }
        >
          Download selected
        </Button>
        <Button
          variant="destructive"
          disabled={busy || !chosen.length}
          onClick={() =>
            void step(async () => {
              await removeRecovery(
                owner,
                chosen.map((copy) => copy.key),
              );
              onFreed(chosen.length);
            })
          }
        >
          Remove {chosen.length || ''} {chosen.length === 1 ? 'copy' : 'copies'}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Dialog>
  );
}
