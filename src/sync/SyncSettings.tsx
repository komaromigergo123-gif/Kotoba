import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { cloud } from './client';
import { readSyncState } from './engine';
import { subscribeSync, syncSnapshot, syncNow } from './service';
import { Button, Field } from '../components/ui';
import { useApp } from '../app/context';
import { createBackup, download } from '../transfer/files';
import { content, portableTables } from './snapshot';
import { db, initialize } from '../db/database';
import { audioCache } from '../pronunciation/neural';

export function SyncAttention() {
  const state = useSyncExternalStore(subscribeSync, syncSnapshot);
  return ['failed', 'conflict'].includes(state.phase) ? (
    <p role="alert" className="sync-attention">
      {state.phase === 'conflict'
        ? 'Synchronization needs a conflict decision.'
        : 'Progress could not synchronize.'}{' '}
      <Link to="/settings">Open Account & synchronization</Link>
    </p>
  ) : null;
}
export function SyncSettings({ locked = false }: { locked?: boolean }) {
  const state = useSyncExternalStore(subscribeSync, syncSnapshot);
  const { run } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  async function auth(signUp: boolean) {
    if (!cloud) return;
    if (!email.trim() || password.length < 8)
      throw new Error('Enter an email and a password of at least 8 characters.');
    const binding = await readSyncState();
    const existing = (await cloud.auth.getSession()).data.session;
    if (binding && existing) throw new Error('Sign out safely before changing accounts.');
    const result = signUp
      ? await cloud.auth.signUp({ email: email.trim(), password })
      : await cloud.auth.signInWithPassword({ email: email.trim(), password });
    if (result.error) throw result.error;
    if (binding && result.data.user?.id !== binding.owner) {
      await cloud.auth.signOut({ scope: 'local' });
      throw new Error(
        'This library is connected to a different account. Sign into its original account.',
      );
    }
    setPassword('');
    setMessage(
      signUp && !result.data.session
        ? 'Confirm your email, then sign in here.'
        : 'Signed in. Connect this device below.',
    );
    await syncNow('retry');
  }
  async function signOut() {
    if (!cloud || !navigator.locks) return;
    const client = cloud;
    await syncNow();
    await navigator.locks.request('kotoba-sync', async () => {
      await db.transaction('rw', db.tables, async () => {
        const state = await readSyncState();
        if (state && (state.conflict || content(await createBackup()) !== state.base))
          throw new Error('Resolve conflicts and synchronize pending changes before signing out.');
      });
      if (
        !confirm(
          'Sign out and remove this account’s learning data and recovery copies from this device? Remote data is retained. Download a backup first.',
        )
      )
        return;
      // Clear while authenticated. A failed logout leaves an empty device, never another account’s cache.
      await db.transaction('rw', db.tables, async () => {
        const state = await readSyncState();
        if (!state) return; // An unconnected library does not belong to the signed-in account.
        if (state && (state.conflict || content(await createBackup()) !== state.base))
          throw new Error('New local changes must synchronize first.');
        for (const name of portableTables) await db.table(name).clear();
        await db.deviceState.clear();
      });
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw error;
      await audioCache.recordings.clear();
      await initialize();
      location.reload();
    });
  }
  return (
    <section className="panel stack">
      <h2>Account & synchronization</h2>
      {!cloud ? (
        <p>
          Cloud synchronization is not configured. See SETUP.md; local practice and backups remain
          available.
        </p>
      ) : (
        <>
          <span role="status">Sync: {state.phase}</span>
          {state.lastSuccess && (
            <p className="muted">
              Last synchronized: {new Date(state.lastSuccess).toLocaleString()}
            </p>
          )}
          {state.email && !locked ? (
            <>
              <p>{state.email}</p>
              <Button variant="secondary" onClick={() => void syncNow('retry')}>
                Sync now
              </Button>
              {['migration', 'failed'].includes(state.phase) && (
                <>
                  <Button onClick={() => void syncNow('connect')}>
                    Connect device / download existing library
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      if (
                        confirm(
                          'Upload this local library to the account if no remote library exists? A recoverable local copy will be saved first.',
                        )
                      )
                        void syncNow('upload');
                    }}
                  >
                    Confirm initial library upload
                  </Button>
                </>
              )}
              {state.phase === 'conflict' && (
                <>
                  <p>
                    Both versions are preserved. Download both before selecting the complete library
                    to continue with. No automatic merge is attempted.
                  </p>
                  {(['local', 'remote'] as const).map((choice) => (
                    <Button
                      key={choice}
                      variant="secondary"
                      onClick={() => {
                        if (
                          confirm(
                            `Use the complete ${choice} library? Both recovery copies remain on this device.`,
                          )
                        )
                          void syncNow(choice);
                      }}
                    >
                      Use {choice} version
                    </Button>
                  ))}
                </>
              )}
              <Button
                variant="secondary"
                onClick={() =>
                  void run(async () => {
                    download(
                      JSON.stringify(await createBackup()),
                      'kotoba-backup-current.json',
                      'application/json',
                    );
                    const records = await db.deviceState.toArray();
                    const owner = (await cloud?.auth.getSession())?.data.session?.user.id;
                    for (const row of records.filter((r) => r.key.startsWith('sync-recovery-'))) {
                      const recovery = row.value as { owner: string; snapshot: unknown };
                      if (recovery.owner === owner)
                        download(
                          JSON.stringify(recovery.snapshot),
                          `kotoba-backup-${row.key}.json`,
                          'application/json',
                        );
                    }
                    const conflict = (await readSyncState())?.conflict?.snapshot;
                    if (conflict)
                      download(
                        JSON.stringify(conflict),
                        'kotoba-backup-remote-conflict.json',
                        'application/json',
                      );
                  })
                }
              >
                Download recovery copies
              </Button>
              <Button variant="secondary" onClick={() => void run(signOut)}>
                Sign out & clear this device
              </Button>
            </>
          ) : (
            <form
              className="stack"
              onSubmit={(event) => {
                event.preventDefault();
                void run(() => auth(false));
              }}
            >
              <Field label="Email">
                <input
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
              <Field label="Password">
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Button type="submit">Sign in</Button>
              <Button type="button" variant="secondary" onClick={() => void run(() => auth(true))}>
                Create account
              </Button>
            </form>
          )}
          {(state.message || message) && <p role="status">{state.message || message}</p>}
          {state.stage && <p className="muted">Sync stage: {state.stage}</p>}
          <p className="muted">
            Sync runs while Kotoba is open. Offline changes remain on this device until
            reconnection.
          </p>
        </>
      )}
    </section>
  );
}
