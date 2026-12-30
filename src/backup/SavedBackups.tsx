import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { formatWhen } from '../app/when';
import { Button, Dialog } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { download } from '../transfer/download';
import { packLibrary } from './archive';
import { useRestore } from './RestoreBackup';
import { readRollback } from './rollback';
import { getBackupDevice } from './localBackups';
import { hasPendingChanges, localLibrary, readSyncState } from '../sync/engine';
import { content } from '../sync/snapshot';
import { MAX_RECOVERY_COPIES, recoveryReview, removeRecovery } from '../sync/recovery';
import { copyDescription, copyLabel, downloadRecoveryCopies } from '../sync/savedCopies';
import { subscribeSync, syncNow, syncSnapshot } from '../sync/service';

type Reviewed = Awaited<ReturnType<typeof recoveryReview>>[number];
const megabytes = (bytes: number) => `${(bytes / 2 ** 20).toFixed(1)} MB`;
export const backupFileName = (compressed = true) =>
  `kotoba-backup-${new Date().toISOString().slice(0, 10)}.json${compressed ? '.gz' : ''}`;
export async function downloadCurrentBackup() {
  const { file, compressed } = await packLibrary();
  download(file, backupFileName(compressed), file.type);
}

/**
 * Manage saved backups (v0.16.6): one place for every safety backup on this device, opened from
 * Data & backups and from Account's Free up space. It distinguishes the current library (a file
 * to download), automatic folder backups (files in the chosen folder) and the backups sync saves
 * in this browser before it replaces or compares the library. Only the last kind can be removed
 * here: the latest pair and a copy an open conflict needs are protected, and removal needs a
 * selection and a confirmation. Copies of settled decisions are also rotated when sync needs the
 * room (v0.17.0, `rotateSettled`). When sync is paused
 * because that space is full, a removal retries synchronization; success is reported by sync.
 */
export function SavedBackups({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notify } = useApp();
  const sync = useSyncExternalStore(subscribeSync, syncSnapshot);
  const folder = useLiveQuery(getBackupDevice, []);
  const [owner, setOwner] = useState<string>();
  const [copies, setCopies] = useState<Reviewed[]>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [confirm, confirmation] = useConfirm();
  const [restore, restoreConfirmation] = useRestore();
  const rollback = useLiveQuery(async () => (open ? await readRollback() : undefined), [open]);
  const paused = sync.storageFull && sync.phase !== 'conflict';
  useEffect(() => {
    if (!open) return;
    let current = true;
    setCopies(undefined);
    setError('');
    void (async () => {
      const state = await readSyncState();
      const local = content(await localLibrary(state?.base));
      const who = sync.owner || state?.owner;
      if (!who) {
        if (current) {
          setOwner(undefined);
          setCopies([]);
        }
        return;
      }
      const reviewed = await recoveryReview(
        who,
        local,
        state?.owner !== who || state.conflict
          ? undefined
          : !state.rows
            ? state.base
            : (await hasPendingChanges(state))
              ? undefined
              : local,
      );
      if (!current) return;
      setOwner(who);
      setCopies(reviewed);
      // Backups identical to the synchronized library on this device start selected.
      setSelected(new Set(reviewed.filter((c) => !c.kept && c.synchronized).map((c) => c.key)));
    })().catch((e: unknown) => {
      if (current) setError(e instanceof Error ? e.message : 'Saved backups could not be read.');
    });
    return () => {
      current = false;
    };
    // `revision` reloads the list after a removal.
  }, [open, sync.owner, revision]);
  useEffect(() => {
    if (open) setDownloaded(new Set());
  }, [open]);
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
  async function remove() {
    const count = chosen.length;
    const noun = count === 1 ? 'saved backup' : 'saved backups';
    await confirm({
      title: `Remove ${count} ${noun}?`,
      message: `${chosen
        .map((copy) => `${copyLabel(copy)} (${formatWhen(copy.savedAt)})`)
        .join(', ')}. Your current library and your account are not changed.`,
      children: unsaved.length ? (
        <p className="error">
          {unsaved.length === count ? 'They' : `${unsaved.length} of them`} may hold a version that
          exists only on this device and {unsaved.length === 1 ? 'was' : 'were'} not downloaded.
          This can’t be undone.
        </p>
      ) : (
        <p className="muted">This can’t be undone.</p>
      ),
      confirmLabel: `Remove ${count === 1 ? 'backup' : 'backups'}`,
      destructive: true,
      action: async () => {
        await removeRecovery(
          owner!,
          chosen.map((copy) => copy.key),
        );
        setSelected(new Set());
        setRevision((r) => r + 1);
        if (paused) {
          notify(`${count} ${noun} removed. Synchronizing again.`);
          onClose();
          void syncNow('retry');
        } else notify(`${count} ${noun} removed.`);
      },
    });
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Saved backups"
      className="saved-backups"
      busy={busy}
    >
      {confirmation}
      {restoreConfirmation}
      <div className="stack saved-backups-body">
        {paused && (
          <p className="notice" data-tone="warning">
            Synchronization is paused because the space for backups saved before sync is full.
            Remove backups you no longer need below; sync then continues.
          </p>
        )}
        <section className="saved-group" aria-labelledby="saved-current">
          <h3 id="saved-current">Your library now</h3>
          <p className="muted">
            A backup file of your words, progress and preferences as they are now.
          </p>
          <div className="settings-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void step(downloadCurrentBackup)}
            >
              Download backup
            </Button>
          </div>
        </section>
        {rollback && (
          <section className="saved-group" aria-labelledby="saved-rollback">
            <h3 id="saved-rollback">Before the last restore</h3>
            <p className="muted">
              Saved {formatWhen(rollback.savedAt)}: {rollback.words} words, {rollback.answers}{' '}
              answers · {megabytes(rollback.bytes)}. The next restore replaces this copy.
            </p>
            <div className="settings-actions">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void step(async () => {
                    await restore(await rollback.open());
                  })
                }
              >
                Go back to this library
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void step(async () =>
                    download(
                      await rollback.open(),
                      `kotoba-backup-before-restore.json${rollback.gzip ? '.gz' : ''}`,
                      rollback.gzip ? 'application/gzip' : 'application/json',
                    ),
                  )
                }
              >
                Download this copy
              </Button>
            </div>
          </section>
        )}
        <section className="saved-group" aria-labelledby="saved-folder">
          <h3 id="saved-folder">Automatic backups</h3>
          <p className="muted">
            {folder?.directory
              ? `${folder.files.length} ${folder.files.length === 1 ? 'file' : 'files'} in the folder “${folder.directory.name}” on this device.${folder.lastSuccess ? ` Last saved: ${formatWhen(folder.lastSuccess)}.` : ''} Open that folder to use them; Kotoba removes only its own older files there.`
              : 'Not set up. Automatic backups save a file to a folder on this device each day.'}
          </p>
        </section>
        <section className="saved-group" aria-labelledby="saved-sync">
          <h3 id="saved-sync">Saved automatically before sync</h3>
          <p className="muted">
            Before synchronization replaces, compares or combines your library, Kotoba keeps a full
            copy in this browser. Room for {MAX_RECOVERY_COPIES} backups or 256 MB; when it is
            needed, the oldest copies of finished sync decisions are removed first.
          </p>
          {!copies ? (
            !error && <p role="status">Reading saved backups…</p>
          ) : !owner || !copies.length ? (
            <p className="muted">None on this device.</p>
          ) : (
            <>
              <p className="muted">
                {copies.length} {copies.length === 1 ? 'backup' : 'backups'} · {megabytes(total)}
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
                          {copy.savedAt ? formatWhen(copy.savedAt) : 'Earlier'} ·{' '}
                          {megabytes(copy.bytes)}
                        </small>
                        <small className="muted">
                          {copy.kept
                            ? 'Protected: the most recent, or needed for a sync decision'
                            : copy.synchronized
                              ? 'Same as your synchronized library'
                              : downloaded.has(copy.key)
                                ? 'Downloaded'
                                : copyDescription(copy)}
                        </small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {!!unsaved.length && (
                <p className="muted">
                  Download the selected backups first if you may need these versions later.
                </p>
              )}
              <div className="settings-actions">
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
                  onClick={() => void step(remove)}
                >
                  Remove selected
                </Button>
              </div>
            </>
          )}
        </section>
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
