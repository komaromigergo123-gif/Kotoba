import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { Button, Field } from '../components/ui';
import { db } from '../db/database';
import {
  backupSupported,
  chooseBackupFolder,
  getBackupDevice,
  runLocalBackup,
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
            notify('Automatic backup needs attention. See Settings → Data & backups.');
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
export function BackupSettings() {
  const { settings, run, notify } = useApp();
  const state = useLiveQuery(getBackupDevice, []);
  const [busy, setBusy] = useState(false);
  const supported = backupSupported();
  const value = settings.automaticBackups ?? {
    enabled: false,
    frequencyHours: 24 as const,
    retain: 14,
  };
  const save = (change: Partial<typeof value>) =>
    void run(() =>
      db.transaction('rw', db.settings, async () => {
        const latest = await db.settings.get('user');
        return db.settings.update('user', {
          automaticBackups: { ...value, ...latest?.automaticBackups, ...change },
        });
      }),
    );
  const backup = () =>
    void run(async () => {
      setBusy(true);
      try {
        notify(await runLocalBackup(true));
      } finally {
        setBusy(false);
      }
    });
  return (
    <section className="panel stack">
      <h2>Automatic backups</h2>
      {!supported && (
        <p>Folder backups are unavailable in this browser. Use Download full backup.</p>
      )}
      <label className="check-line">
        <input
          type="checkbox"
          disabled={!supported}
          checked={value.enabled}
          onChange={(e) => save({ enabled: e.target.checked })}
        />
        Enable automatic backups
      </label>
      <div className="inline">
        <Button
          disabled={!supported || busy}
          variant="secondary"
          onClick={() =>
            void run(async () => {
              try {
                await chooseBackupFolder();
              } catch (error) {
                if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
              }
            })
          }
        >
          {state?.directory ? 'Change backup folder' : 'Choose backup folder'}
        </Button>
        {state?.directory && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await state.directory!.requestPermission({ mode: 'readwrite' });
                notify(
                  result === 'granted'
                    ? 'Folder access granted.'
                    : 'Folder access denied. Manual downloads remain available.',
                );
              })
            }
          >
            Grant folder access
          </Button>
        )}
      </div>
      {state?.directory && <p>Folder: {state.directory.name}</p>}
      <Field label="Backup frequency">
        <select
          value={value.frequencyHours}
          onChange={(e) => save({ frequencyHours: Number(e.target.value) as 1 | 24 | 168 })}
        >
          <option value="1">Hourly during use</option>
          <option value="24">Daily during use</option>
          <option value="168">Weekly during use</option>
        </select>
      </Field>
      <Field label="Backups to retain">
        <input
          type="number"
          min="1"
          max="100"
          value={value.retain}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n >= 1 && n <= 100) save({ retain: n });
          }}
        />
      </Field>
      <Button disabled={!supported || !state?.directory || busy} onClick={backup}>
        Back up now
      </Button>
      <p>
        Last backup: {state?.lastSuccess ? new Date(state.lastSuccess).toLocaleString() : 'None'}
      </p>
      <p role="status">{state?.status ?? 'Choose a folder and enable backups to start.'}</p>
      <p className="muted">
        Runs while Kotoba is open with folder access. Retention removes only verified Kotoba
        backups. Choose the folder again after restoring.
      </p>
    </section>
  );
}
