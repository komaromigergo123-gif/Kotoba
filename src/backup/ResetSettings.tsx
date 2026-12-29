import { useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download } from 'lucide-react';
import { useApp } from '../app/context';
import { ConfirmDialog, useConfirm } from '../components/ConfirmDialog';
import { Button, Field } from '../components/ui';
import { cloud } from '../sync/client';
import { readBinding, readSyncState } from '../sync/engine';
import { hasPendingChanges } from '../sync/engine';
import { clearAccountCaches } from '../sync/leaveDevice';
import { subscribeSync, syncNow, syncSnapshot } from '../sync/service';
import { useSignOut } from '../sync/useSignOut';
import { resetLibrary } from './reset';
import { downloadCurrentBackup } from './SavedBackups';

/**
 * Where a reset lives (v0.17.0, issue #22 decision 46). A device connected to an account offers
 * two separate actions: removing the library from this device only, which keeps the account and
 * signs out, and resetting everywhere, which needs a typed confirmation. A device without an
 * account holds the only copy, so its one reset needs the typed confirmation as well.
 */
export function ResetSettings() {
  const { run, notify } = useApp();
  const sync = useSyncExternalStore(subscribeSync, syncSnapshot);
  const connected = useLiveQuery(async () => !!(await readBinding()), [], false);
  const [signOut, signOutConfirmation] = useSignOut();
  const [confirmNothing, nothing] = useConfirm();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const word = connected ? 'RESET EVERYWHERE' : 'RESET';
  const start = () => {
    setTyped('');
    setOpen(true);
  };
  async function reset() {
    if (connected) {
      const owner = sync.owner;
      if (!navigator.onLine || !owner)
        throw new Error('Reset everywhere needs a connection and your sign-in. Nothing changed.');
      // Start from the account's latest revision, so the reset replaces what is there now.
      await syncNow('retry', { owner });
      const state = await readSyncState();
      if (!state || state.conflict || (await hasPendingChanges(state)))
        throw new Error('Kotoba could not synchronize first, so nothing was reset. Try again.');
    }
    await resetLibrary();
    const failed = await clearAccountCaches();
    setOpen(false);
    if (connected) {
      await syncNow('retry', { owner: sync.owner });
      const state = await readSyncState();
      if (!state || state.conflict || (await hasPendingChanges(state))) {
        notify(
          'This device was reset. Your account is updated as soon as synchronization works; see Settings → Account.',
          'warning',
        );
        return;
      }
    }
    if (failed.length)
      notify(
        `Kotoba was reset, but cached ${failed.join(' and ')} could not be removed.`,
        'warning',
      );
    else notify(connected ? 'Kotoba was reset everywhere.' : 'Kotoba was reset.');
  }
  return (
    <>
      {signOutConfirmation}
      {nothing}
      {connected && (
        <section className="panel reset-row">
          <span>
            <strong>Remove from this device</strong>
            <small>Signs out and removes the library here. Your account keeps it.</small>
          </span>
          <Button
            variant="secondary"
            onClick={() =>
              void run(async () => {
                if (sync.owner)
                  return signOut(
                    'Remove Kotoba’s data from this device?',
                    'Remove from this device',
                  );
                await confirmNothing({
                  title: 'Sign in first',
                  message:
                    'Kotoba checks that your account holds everything before it removes this device’s copy.',
                  confirmLabel: 'OK',
                });
              })
            }
          >
            Remove from this device
          </Button>
        </section>
      )}
      <section className="panel reset-row">
        <span>
          <strong>{connected ? 'Reset everywhere' : 'Reset Kotoba'}</strong>
          <small>
            {connected
              ? 'Delete all data in your account and on every device'
              : 'Delete all data on this device and start again'}
          </small>
        </span>
        <Button variant="ghost" className="danger-text" onClick={start}>
          {connected ? 'Reset everywhere' : 'Reset Kotoba'}
        </Button>
      </section>
      <ConfirmDialog
        open={open}
        title={connected ? 'Reset Kotoba everywhere?' : 'Reset Kotoba?'}
        message={
          connected
            ? 'This deletes every word, pack, progress record and preference in your account, on this device and on every other device that synchronizes.'
            : 'This deletes every word, pack, progress record and preference on this device.'
        }
        confirmLabel={connected ? 'Reset everywhere' : 'Reset Kotoba'}
        destructive
        confirmDisabled={typed !== word}
        onCancel={() => setOpen(false)}
        onConfirm={() => run(reset)}
      >
        <p className={connected ? 'error' : 'muted'}>
          {connected
            ? 'To keep the library in your account, cancel and choose Remove from this device.'
            : cloud
              ? 'This device isn’t connected to an account, so no account data changes.'
              : 'Data in other browsers and devices is not affected.'}
        </p>
        <p className="muted">
          This can’t be undone without a backup.{' '}
          <Button variant="ghost" onClick={() => void run(downloadCurrentBackup)}>
            <Download size={16} /> Download backup
          </Button>
        </p>
        <Field label={`Type ${word} to confirm`}>
          <input
            aria-label="Reset confirmation"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
      </ConfirmDialog>
    </>
  );
}
