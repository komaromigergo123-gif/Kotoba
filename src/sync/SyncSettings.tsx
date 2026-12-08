import Dexie from 'dexie';
import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { cloud } from './client';
import { readSyncState } from './engine';
import { assertSyncAccount, subscribeSync, syncSnapshot, syncNow } from './service';
import { Button, Field } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { useApp } from '../app/context';
import { createBackup, download } from '../transfer/files';
import { prepareFullBackup, serializeBackup } from '../backup/capacity';
import { content, portableTables } from './snapshot';
import { db, initialize } from '../db/database';
import { audioCache } from '../pronunciation/neural';
import { useLiveQuery } from 'dexie-react-hooks';
import { GENERATION_KEY, generationOf } from '../study/generation';

export function SyncAttention() {
  const state = useSyncExternalStore(subscribeSync, syncSnapshot);
  return ['failed', 'conflict'].includes(state.phase) ? (
    <p role="alert" className="sync-attention">
      {state.phase === 'conflict'
        ? 'Synchronization needs a conflict decision.'
        : 'Progress could not synchronize.'}{' '}
      <Link to="/settings?section=account">Open Account & synchronization</Link>
    </p>
  ) : null;
}
export function SyncSettings({ locked = false }: { locked?: boolean }) {
  const state = useSyncExternalStore(subscribeSync, syncSnapshot);
  const { run } = useApp();
  const [confirm, confirmation] = useConfirm();
  // A37: when the two versions hold different study-time ledgers, a choice keeps one whole.
  const separateLedgers = useLiveQuery(async () => {
    if (state.phase !== 'conflict') return false;
    const conflict = (await readSyncState())?.conflict?.snapshot;
    const local = (await db.metadata.get(GENERATION_KEY))?.value ?? null;
    return !!conflict && generationOf(conflict) !== local;
  }, [state.phase]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  async function auth(signUp: boolean) {
    if (!cloud) return;
    if (!email.trim() || password.length < 8)
      throw new Error('Enter an email and a password of at least 8 characters.');
    const client = cloud;
    async function authenticate() {
      const binding = await readSyncState();
      const existing = (await client.auth.getSession()).data.session;
      if (binding && existing) throw new Error('Sign out safely before changing accounts.');
      const result = signUp
        ? await client.auth.signUp({ email: email.trim(), password })
        : await client.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw result.error;
      if (binding && result.data.user?.id !== binding.owner) {
        await client.auth.signOut({ scope: 'local' });
        throw new Error(
          'This library is connected to a different account. Sign into its original account.',
        );
      }
      return result.data.session;
    }
    const session = navigator.locks
      ? await navigator.locks.request('kotoba-sync', authenticate)
      : await authenticate();
    setPassword('');
    setMessage(
      signUp && !session
        ? 'Confirm your email, then sign in here.'
        : 'Signed in. Connect this device below.',
    );
    await syncNow('retry');
  }
  async function confirmSync(action: 'upload' | 'local' | 'remote') {
    const owner = state.owner;
    const upload = action === 'upload';
    const decision = await db.transaction('r', db.tables, async () => {
      const binding = await readSyncState();
      if (upload ? !!binding : binding?.owner !== owner || !binding.conflict)
        throw new Error('Synchronization changed. Review the action again.');
      return {
        owner,
        library: content(await createBackup(), false),
        conflictRevision: binding?.conflict?.revision,
      };
    });
    await confirm({
      title: upload ? 'Upload this local library?' : `Use the complete ${action} library?`,
      message: upload
        ? 'It is uploaded to the account only if no remote library exists. A recoverable local copy will be saved first.'
        : 'Both recovery copies remain on this device.',
      confirmLabel: upload ? 'Upload library' : `Use ${action} version`,
      action: () => syncNow(action, decision),
    });
  }
  async function signOut() {
    if (!cloud || !navigator.locks) return;
    const client = cloud;
    const owner = state.owner;
    async function checkAccount() {
      const { data, error } = await client.auth.getSession();
      if (error) throw new Error('Unable to read authentication. Sign in again.');
      assertSyncAccount(data.session?.user.id, owner);
    }
    await syncNow('sync', { owner });
    const approvedBinding = await navigator.locks.request('kotoba-sync', async () => {
      await checkAccount();
      return db.transaction('r', db.tables, async () => {
        const binding = await readSyncState();
        if (binding && binding.owner !== owner)
          throw new Error('This device belongs to another account.');
        if (binding && (binding.conflict || content(await createBackup()) !== binding.base))
          throw new Error('Resolve conflicts and synchronize pending changes before signing out.');
        return binding;
      });
    });
    await confirm({
      title: 'Sign out and clear this device?',
      message:
        'This removes this account’s learning data and recovery copies from this device. Remote data is retained. Download a backup first.',
      confirmLabel: 'Sign out & clear this device',
      destructive: true,
      action: () => navigator.locks.request('kotoba-sync', clearDevice),
    });
    async function clearDevice() {
      await checkAccount();
      // Clear while authenticated. A failed logout leaves an empty device, never another account’s cache.
      await db.transaction('rw', db.tables, async () => {
        const binding = await readSyncState();
        if (
          binding?.owner !== approvedBinding?.owner ||
          binding?.revision !== approvedBinding?.revision ||
          binding?.base !== approvedBinding?.base
        )
          throw new Error('Synchronization changed. Review sign-out again.');
        if (!binding) return; // An unconnected library does not belong to the signed-in account.
        if (binding.conflict || content(await createBackup()) !== binding.base)
          throw new Error('New local changes must synchronize first.');
        await Dexie.waitFor(checkAccount());
        for (const name of portableTables) await db.table(name).clear();
        await db.deviceState.clear();
      });
      await checkAccount();
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw error;
      await audioCache.recordings.clear();
      await initialize();
      location.reload();
    }
  }
  return (
    <section className="panel stack">
      {confirmation}
      <h2>Account & synchronization</h2>
      {!cloud ? (
        <p>
          Cloud sync is not configured. Local practice and backups work offline. Setup: SETUP.md.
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
                  <Button variant="secondary" onClick={() => void run(() => confirmSync('upload'))}>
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
                  {separateLedgers && (
                    <p>
                      Study time was reset or replaced separately on each side. The chosen version
                      keeps only its own study time; the other stays in the recovery copies.
                    </p>
                  )}
                  {(['local', 'remote'] as const).map((choice) => (
                    <Button
                      key={choice}
                      variant="secondary"
                      onClick={() => void run(() => confirmSync(choice))}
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
                    // Compact files under the shared local backup limit (A32); one oversized
                    // copy is reported without preventing the others.
                    const failures: string[] = [];
                    const offer = (value: () => unknown, name: string) => {
                      try {
                        download(serializeBackup(value()), name, 'application/json');
                      } catch (error) {
                        failures.push(error instanceof Error ? error.message : String(error));
                      }
                    };
                    const current = (await prepareFullBackup()).backup;
                    offer(() => current, 'kotoba-backup-current.json');
                    const records = await db.deviceState.toArray();
                    const owner = (await cloud?.auth.getSession())?.data.session?.user.id;
                    for (const row of records.filter((r) => r.key.startsWith('sync-recovery-'))) {
                      const recovery = row.value as { owner: string; snapshot: unknown };
                      if (recovery.owner === owner)
                        offer(() => recovery.snapshot, `kotoba-backup-${row.key}.json`);
                    }
                    const conflict = (await readSyncState())?.conflict?.snapshot;
                    if (conflict) offer(() => conflict, 'kotoba-backup-remote-conflict.json');
                    if (failures.length) throw new Error(failures.join(' '));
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
            Sync runs while Kotoba is open. Offline changes upload after reconnection.
          </p>
        </>
      )}
    </section>
  );
}
