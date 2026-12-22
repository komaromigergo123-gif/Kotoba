import Dexie from 'dexie';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cloud } from './client';
import { localLibrary, readSyncState } from './engine';
import { assertSyncAccount, subscribeSync, syncSnapshot, syncNow } from './service';
import { Button, Field } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { useApp } from '../app/context';
import { content, portableTables } from './snapshot';
import { db, initialize } from '../db/database';
import { audioCache, resetNeuralRequests } from '../pronunciation/neural';
import { audioPrefetch } from '../pronunciation/prefetch';
import { useLiveQuery } from 'dexie-react-hooks';
import { GENERATION_KEY, generationOf } from '../study/generation';
import { conflictSnapshot } from './recovery';
import { downloadRecoveryCopies } from './savedCopies';
import { SavedBackups } from '../backup/SavedBackups';
import { formatWhen } from '../app/when';

/** Plain-language synchronization states (v0.16.0); `data-sync-phase` keeps the raw state. */
const phaseLabels: Record<string, string> = {
  disconnected: 'Not connected',
  syncing: 'Synchronizing…',
  synced: 'Up to date',
  pending: 'Changes waiting to synchronize',
  offline: 'Offline · changes synchronize after reconnection',
  migration: 'Connect this device to finish setup',
  conflict: 'Needs a decision: two versions of the library',
  failed: 'Synchronization failed',
};
const STORAGE_FULL = 'Synchronization paused';
/** The headline of the Account status: real state only, never success before it happens. */
function headline(state: ReturnType<typeof syncSnapshot>) {
  if (state.storageFull && state.phase !== 'conflict') return STORAGE_FULL;
  // A retry in progress is neither success nor a final failure (v0.16.3).
  if (state.phase === 'failed' && state.retryable && !state.attention)
    return 'Retrying synchronization automatically';
  return phaseLabels[state.phase] ?? state.phase;
}
export function SyncAttention() {
  const state = useSyncExternalStore(subscribeSync, syncSnapshot);
  const location = useLocation();
  // Account itself shows the status and its action (v0.16.6): no link to the open page.
  if (location.pathname === '/settings' && location.search.includes('section=account')) return null;
  // Transient, automatically retried failures stay in Account (v0.16.3): during study a sync can
  // meet an answer being saved or a short network loss, and the next attempt recovers.
  return navigator.locks && (state.phase === 'conflict' || state.attention) ? (
    <p role="alert" className="sync-attention">
      {state.phase === 'conflict'
        ? 'Synchronization needs a conflict decision.'
        : state.storageFull
          ? 'Synchronization is paused: space for saved backups is full.'
          : 'Progress could not synchronize.'}{' '}
      <Link to="/settings?section=account">Open Account</Link>
    </p>
  ) : null;
}
export function SyncSettings({ locked = false }: { locked?: boolean }) {
  const state = useSyncExternalStore(subscribeSync, syncSnapshot);
  const { run } = useApp();
  const [confirm, confirmation] = useConfirm();
  const [cleaning, setCleaning] = useState(false);
  const paused = state.storageFull && state.phase !== 'conflict';
  // Initial connection is offered only to a device not bound to this account (v0.16.6).
  const unconnected =
    !state.connected && (state.phase === 'migration' || state.phase === 'failed') && !paused;
  // A37: when the two versions hold different study-time ledgers, a choice keeps one whole.
  const separateLedgers = useLiveQuery(async () => {
    if (state.phase !== 'conflict') return false;
    const stored = (await readSyncState())?.conflict;
    const conflict = stored && (await conflictSnapshot(stored));
    const local = (await db.metadata.get(GENERATION_KEY))?.value ?? null;
    return !!conflict && generationOf(conflict) !== local;
  }, [state.phase]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const lockSupported = !!navigator.locks;
  const [locklessEmail, setLocklessEmail] = useState<string>();
  const signedInEmail = lockSupported ? state.email : locklessEmail;
  useEffect(() => {
    if (lockSupported || !cloud) return;
    let active = true;
    const {
      data: { subscription },
    } = cloud.auth.onAuthStateChange((_event, session) => {
      if (active) setLocklessEmail(session?.user.email);
    });
    void cloud.auth.getSession().then(({ data }) => {
      if (active) setLocklessEmail(data.session?.user.email);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [lockSupported]);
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
        : lockSupported
          ? 'Signed in. Connect this device below.'
          : 'Signed in.',
    );
    if (lockSupported) await syncNow('retry');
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
        library: content(await localLibrary(binding?.base), false),
        conflictRevision: binding?.conflict?.revision,
      };
    });
    await confirm({
      title: upload
        ? 'Upload this device’s library?'
        : action === 'local'
          ? 'Keep this device’s version?'
          : 'Use the account version?',
      message: upload
        ? 'It becomes your account’s library, only if the account has none yet. A backup of it is saved on this device first.'
        : action === 'local'
          ? 'Your account’s library is replaced by this device’s library, and your other devices receive it. Both versions stay saved on this device.'
          : 'This device’s library is replaced by your account’s library. Both versions stay saved on this device.',
      confirmLabel: upload
        ? 'Upload library'
        : action === 'local'
          ? 'Keep this device’s version'
          : 'Use account version',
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
        if (
          binding &&
          (binding.conflict || content(await localLibrary(binding.base)) !== binding.base)
        )
          throw new Error('Resolve conflicts and synchronize pending changes before signing out.');
        return binding;
      });
    });
    await confirm({
      title: 'Sign out?',
      message:
        'Your synchronized words, progress and preferences stay in your account. Kotoba removes its copy from this device, including backups saved before sync. Sign in again to download it.',
      confirmLabel: 'Sign out',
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
        if (binding.conflict || content(await localLibrary(binding.base)) !== binding.base)
          throw new Error('New local changes must synchronize first.');
        await Dexie.waitFor(checkAccount());
        for (const name of portableTables) await db.table(name).clear();
        await db.deviceState.clear();
      });
      await checkAccount();
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw error;
      // No prepared or in-flight neural request outlives the account (v0.16.4).
      audioPrefetch.stop();
      resetNeuralRequests();
      await audioCache.recordings.clear();
      await initialize();
      location.reload();
    }
  }
  return (
    <section className="panel stack">
      {confirmation}
      <h2>Account</h2>
      {!cloud ? (
        <p>
          Synchronization isn’t available in this build. Local practice and backups work offline.
        </p>
      ) : (
        <>
          {!lockSupported && (
            <p role="status">
              Synchronization and clearing this device on sign-out require Web Locks. Open Kotoba in
              a browser with Web Locks support to use these actions.
            </p>
          )}
          {signedInEmail && !locked ? (
            <>
              {/* One status and the action it needs (v0.16.6). Healthy: status, last sync,
                  Sync now and Sign out. Saved backups are managed in Data & backups. */}
              {lockSupported ? (
                <div className="account-status">
                  <p className="account-email">{signedInEmail}</p>
                  <p
                    role="status"
                    className="sync-status"
                    data-sync-phase={state.phase}
                    data-storage-full={paused || undefined}
                    data-tone={
                      paused ||
                      state.phase === 'conflict' ||
                      (state.phase === 'failed' && state.attention)
                        ? 'warning'
                        : undefined
                    }
                  >
                    {headline(state)}
                  </p>
                  {paused ? (
                    <p className="muted">
                      The space for backups saved before sync is full on this device. Free up space
                      to continue; your learning data is unchanged.
                    </p>
                  ) : (
                    state.lastSuccess &&
                    !unconnected && (
                      <p className="muted">Last synchronized: {formatWhen(state.lastSuccess)}</p>
                    )
                  )}
                  {/* The reason of a failure that needs attention, or of a refused decision. */}
                  {((state.phase === 'failed' && state.attention) || state.phase === 'conflict') &&
                    !paused &&
                    !unconnected &&
                    state.message && <p className="muted">{state.message}</p>}
                </div>
              ) : (
                <p>{signedInEmail}</p>
              )}
              {lockSupported && unconnected && (
                <div className="stack sync-decision">
                  <p>
                    This device isn’t connected to your account yet. Connect it to use the library
                    in your account; if both have different libraries, you choose which to keep.
                  </p>
                  {state.phase === 'failed' && state.message && (
                    <p className="muted">{state.message}</p>
                  )}
                  <div className="settings-actions">
                    <Button onClick={() => void syncNow('connect')}>Connect this device</Button>
                    <Button
                      variant="secondary"
                      onClick={() => void run(() => confirmSync('upload'))}
                    >
                      Upload this device’s library
                    </Button>
                  </div>
                  <p className="muted">Upload only when your account has no library yet.</p>
                </div>
              )}
              {lockSupported && state.phase === 'conflict' && (
                <div className="stack sync-decision">
                  <p>
                    This device and your account have different versions of your library. Choose the
                    one to continue with; the other is not merged. Both stay saved on this device,
                    and you can download them first.
                  </p>
                  {separateLedgers && (
                    <p>
                      Study time was reset or replaced separately on each side. The chosen version
                      keeps only its own study time.
                    </p>
                  )}
                  <ul className="sync-choices">
                    <li>
                      <strong>Keep this device’s version</strong>: your account and other devices
                      receive this device’s library.
                    </li>
                    <li>
                      <strong>Use account version</strong>: this device’s library is replaced by the
                      one in your account.
                    </li>
                  </ul>
                  <div className="settings-actions">
                    <Button
                      variant="secondary"
                      onClick={() => void run(() => confirmSync('local'))}
                    >
                      Keep this device’s version
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void run(() => confirmSync('remote'))}
                    >
                      Use account version
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => void run(() => downloadRecoveryCopies(state.owner))}
                    >
                      Download both versions
                    </Button>
                  </div>
                </div>
              )}
              <div className="settings-actions">
                {lockSupported && paused && (
                  <Button onClick={() => setCleaning(true)}>Free up space</Button>
                )}
                {lockSupported && !paused && !unconnected && state.phase !== 'conflict' && (
                  <Button
                    variant="secondary"
                    disabled={state.phase === 'syncing'}
                    onClick={() => void syncNow('retry')}
                  >
                    Sync now
                  </Button>
                )}
                <Button
                  variant="secondary"
                  disabled={!lockSupported}
                  onClick={() => void run(signOut)}
                >
                  Sign out
                </Button>
              </div>
              <SavedBackups open={cleaning} onClose={() => setCleaning(false)} />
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
          {(signedInEmail && !locked ? message : (lockSupported && state.message) || message) && (
            <p role="status">
              {signedInEmail && !locked ? message : (lockSupported && state.message) || message}
            </p>
          )}
          {!(signedInEmail && !locked) && (
            <p className="muted">
              Sign in to keep your words and progress in sync across devices. Sync runs while Kotoba
              is open.
            </p>
          )}
        </>
      )}
    </section>
  );
}
