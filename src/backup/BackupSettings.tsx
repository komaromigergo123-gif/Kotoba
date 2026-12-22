import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { Button } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { db } from '../db/database';
import { formatWhen } from '../app/when';
import {
  STANDARD_BACKUPS,
  backupSupported,
  getBackupDevice,
  pickBackupFolder,
  runLocalBackup,
  setUpBackupFolder,
} from './localBackups';

export function useAutomaticBackups() {
  const { ready, settings, notify } = useApp();
  useEffect(() => {
    if (!ready || !settings.automaticBackups?.enabled || !backupSupported()) return;
    let stopped = false;
    let warned = false;
    const check = () =>
      void runLocalBackup()
        .then((status) => {
          if (
            !stopped &&
            !warned &&
            /failed|permission required|Choose a backup folder/i.test(status)
          ) {
            warned = true;
            notify('Automatic backup needs attention. See Settings → Data & backups.', 'warning');
          }
        })
        .catch(() => {
          /* Detailed folder state remains in Settings. */
        });
    const first = setTimeout(check, 10000);
    const interval = setInterval(check, 60000);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [
    ready,
    settings.automaticBackups?.enabled,
    settings.automaticBackups?.frequencyHours,
    settings.automaticBackups?.retain,
  ]);
}

const frequencyNames: Record<number, string> = { 1: 'Hourly', 24: 'Daily', 168: 'Weekly' };
/** The policy in one line; a schedule saved before v0.16.6 is shown as it really runs. */
const policy = (value: { frequencyHours: number; retain: number }) =>
  `${frequencyNames[value.frequencyHours] ?? 'Daily'} while Kotoba is open · keeps the last ${value.retain} ${value.retain === 1 ? 'backup' : 'backups'}`;
const isStandard = (value: { frequencyHours: number; retain: number }) =>
  value.frequencyHours === STANDARD_BACKUPS.frequencyHours &&
  value.retain === STANDARD_BACKUPS.retain;

/**
 * Automatic folder backups (v0.16.6): off shows one setup action; setup picks a folder, writes a
 * first verified backup and turns backups on only when that succeeds. On shows the last backup,
 * the folder, Change folder and Turn off. Folder access lost after a browser restart offers
 * Allow folder access. A schedule saved by an earlier version keeps running unchanged until the
 * learner chooses the standard one, after a disclosure of any older files that would be removed.
 */
export function BackupSettings() {
  const { settings, run, notify } = useApp();
  const device = useLiveQuery(getBackupDevice, []);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirm, confirmation] = useConfirm();
  const supported = backupSupported();
  const value = settings.automaticBackups;
  const on = !!value?.enabled && !!device?.directory;
  // The browser is asked for the real permission: the last run's status can be out of date after
  // access was revoked, allowed again or a library was restored (v0.17.0).
  const directory = device?.directory;
  const [access, setAccess] = useState<PermissionState>();
  useEffect(() => {
    if (!directory) return setAccess(undefined);
    let current = true;
    const check = () => {
      if (document.hidden) return;
      directory
        .queryPermission({ mode: 'readwrite' })
        .catch((): PermissionState => 'denied')
        .then((state) => current && setAccess(state));
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      current = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [directory, device?.status]);
  const needsAccess = on && access !== undefined && access !== 'granted';
  const missingFolder = !!value?.enabled && !!device && !directory;
  const failed = on && !needsAccess && /failed|could not be removed/i.test(device?.status ?? '');

  async function chooseFolder(changing: boolean) {
    setProblem('');
    let directory;
    try {
      directory = await pickBackupFolder();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setProblem(
          changing ? 'No folder chosen. Nothing changed.' : 'Setup cancelled. Nothing changed.',
        );
        return;
      }
      throw error;
    }
    setBusy(true);
    try {
      // Changing the folder keeps the schedule; a new setup uses the standard one.
      const preferences =
        changing && value
          ? { frequencyHours: value.frequencyHours, retain: value.retain }
          : STANDARD_BACKUPS;
      const result = await setUpBackupFolder(directory, preferences);
      if (!result.saved) {
        setProblem(
          /permission/i.test(result.status)
            ? 'Kotoba was not allowed to save in that folder. Nothing changed.'
            : `${result.status.replace(/ Earlier backups retained\.$/, '')} Nothing changed.`,
        );
        return;
      }
      notify(
        changing
          ? `Backups now go to “${directory.name}”. A first backup was saved.`
          : 'Automatic backups are on. A first backup was saved.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (!supported)
    return (
      <div className="stack backup-auto">
        <h3>Automatic backups</h3>
        <p className="muted">
          This browser can’t save backups to a folder. Use Download backup to keep a copy.
        </p>
      </div>
    );
  return (
    <div className="stack backup-auto" data-automatic-backups={on ? 'on' : 'off'}>
      {confirmation}
      <h3>Automatic backups</h3>
      {!on ? (
        <>
          {missingFolder && (
            <p className="notice" data-tone="warning" role="status">
              Automatic backups are not running: this device has no backup folder. Set them up
              again.
            </p>
          )}
          <p className="muted">
            Saves a backup to a folder on this device once a day while Kotoba is open.
          </p>
          <div className="settings-actions">
            <Button disabled={busy} onClick={() => void run(() => chooseFolder(false))}>
              Set up automatic backups
            </Button>
          </div>
        </>
      ) : (
        <>
          <dl className="backup-facts">
            <div>
              <dt>Last backup</dt>
              <dd>{device?.lastSuccess ? formatWhen(device.lastSuccess) : 'Not yet'}</dd>
            </div>
            <div>
              <dt>Folder</dt>
              <dd>{device?.directory?.name}</dd>
            </div>
          </dl>
          <p className="muted">{policy(value!)}</p>
          {needsAccess && (
            <p className="notice" data-tone="warning" role="status">
              Kotoba needs permission to keep saving to this folder.
            </p>
          )}
          {failed && (
            <p className="notice" data-tone="warning" role="status">
              {device?.status}
            </p>
          )}
          <div className="settings-actions">
            {needsAccess && (
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const result = await device!.directory!.requestPermission({
                      mode: 'readwrite',
                    });
                    if (result !== 'granted') {
                      notify(
                        'Folder access was not allowed. Download backup still works.',
                        'warning',
                      );
                      return;
                    }
                    notify(await runLocalBackup(true));
                  })
                }
              >
                Allow folder access
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void run(() => chooseFolder(true))}
            >
              Change folder
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await db.settings.update('user', {
                    automaticBackups: { ...value!, enabled: false },
                  });
                  notify('Automatic backups are off. Saved files stay in the folder.');
                })
              }
            >
              Turn off
            </Button>
            {!isStandard(value!) && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const extra = Math.max(
                      0,
                      (device?.files.length ?? 0) - STANDARD_BACKUPS.retain,
                    );
                    await confirm({
                      title: 'Use the standard schedule?',
                      message: `Backups run daily while Kotoba is open and the last ${STANDARD_BACKUPS.retain} are kept.`,
                      children:
                        extra > 0 ? (
                          <p className="error">
                            At the next backup, the {extra} oldest{' '}
                            {extra === 1 ? 'backup Kotoba saved' : 'backups Kotoba saved'} in this
                            folder will be removed. Other files are never touched.
                          </p>
                        ) : undefined,
                      confirmLabel: 'Use standard schedule',
                      destructive: extra > 0,
                      action: () =>
                        db.settings.update('user', {
                          automaticBackups: { enabled: true, ...STANDARD_BACKUPS },
                        }),
                    });
                  })
                }
              >
                Use standard schedule
              </Button>
            )}
          </div>
        </>
      )}
      {problem && (
        <p className="notice" data-tone="warning" role="status">
          {problem}
        </p>
      )}
      {busy && <p role="status">Saving a first backup…</p>}
    </div>
  );
}
