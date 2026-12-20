import Dexie from 'dexie';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { cloud } from './client';
import { readSyncState } from './engine';
import { assertSyncAccount, subscribeSync, syncSnapshot, syncNow } from './service';
import { Button, Field, SectionDisclosure } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { useApp } from '../app/context';
import { createBackup } from '../backup/snapshot';
import { content, portableTables } from './snapshot';
import { db, initialize } from '../db/database';
import { audioCache, resetNeuralRequests } from '../pronunciation/neural';
import { audioPrefetch } from '../pronunciation/prefetch';
import { useLiveQuery } from 'dexie-react-hooks';
import { GENERATION_KEY, generationOf } from '../study/generation';
import {
  conflictSnapshot,
  hasUnpinnedRecovery,
  removableRecovery,
  removeRecovery,
} from './recovery';
import { RecoveryCleanup, copyLabel, downloadRecoveryCopies } from './RecoveryCleanup';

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
const STORAGE_FULL = 'Synchronization paused: recovery storage is full';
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
  // Transient, automatically retried failures stay in Account (v0.16.3): during study a sync can
  // meet an answer being saved or a short network loss, and the next attempt recovers.
  return navigator.locks && (state.phase === 'conflict' || state.attention) ? (
    <p role="alert" className="sync-attention">
      {state.phase === 'conflict'
        ? 'Synchronization needs a conflict decision.'
        : state.storageFull
          ? 'Synchronization is paused: recovery storage is full.'
          : 'Progress could not synchronize.'}{' '}
      <Link to="/settings?section=account">Open Account</Link>
    </p>
  ) : null;
}
export function SyncSettings({ locked = false }: { locked?: boolean }) {
  const state = useSyncExternalStore(subscribeSync, syncSnapshot);
  const { run, notify } = useApp();
  const [confirm, confirmation] = useConfirm();
  const [cleaning, setCleaning] = useState(false);
  // A37: when the two versions hold different study-time ledgers, a choice keeps one whole.
  const separateLedgers = useLiveQuery(async () => {
    if (state.phase !== 'conflict') return false;
    const stored = (await readSyncState())?.conflict;
    const conflict = stored && (await conflictSnapshot(stored));
    const local = (await db.metadata.get(GENERATION_KEY))?.value ?? null;
    return !!conflict && generationOf(conflict) !== local;
  }, [state.phase]);
  // A16: copies the learner may remove after reviewing them (never the pinned pair).
  const removable = useLiveQuery(
    async () => !!state.owner && hasUnpinnedRecovery(state.owner),
    [state.owner],
  );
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
  async function removeOlderCopies() {
    const owner = state.owner;
    const copies = await removableRecovery(owner);
    if (!copies.length) throw new Error('No older recovery copies of this account to remove.');
    const size = copies.reduce((sum, copy) => sum + copy.bytes, 0) / 2 ** 20;
    await confirm({
      title: `Remove ${copies.length} older recovery ${copies.length === 1 ? 'copy' : 'copies'}?`,
      message: (
        <>
          {copies
            .map(
              (copy) =>
                `${copyLabel(copy)}${copy.savedAt ? ` from ${new Date(copy.savedAt).toLocaleString()}` : ''}`,
            )
            .join(', ')}{' '}
          ({size.toFixed(1)} MB). The latest copies of both libraries and any copy an open conflict
          needs are kept. Download recovery copies first if you may need these.
        </>
      ),
      confirmLabel: 'Remove copies',
      destructive: true,
      action: () =>
        removeRecovery(
          owner,
          copies.map((copy) => copy.key),
        ),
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
              {/* The primary status and action first (v0.16.5): Up to date with Sync now, or
                  paused storage with Free up space. Every decision stays visible. */}
              {lockSupported && (
                <div className="sync-summary">
                  <div>
                    <p
                      role="status"
                      className="sync-status"
                      data-sync-phase={state.phase}
                      data-storage-full={state.storageFull || undefined}
                    >
                      {headline(state)}
                    </p>
                    {state.storageFull && state.phase !== 'conflict' ? (
                      <p className="muted">
                        Free up space to continue. Your learning data on this device is unchanged.
                      </p>
                    ) : (
                      state.lastSuccess && (
                        <p className="muted">
                          Last synchronized: {new Date(state.lastSuccess).toLocaleString()}
                        </p>
                      )
                    )}
                    <p className="muted">{signedInEmail}</p>
                  </div>
                  {state.storageFull && state.phase !== 'conflict' ? (
                    <Button onClick={() => setCleaning(true)}>Free up space</Button>
                  ) : (
                    <Button
                      variant="secondary"
                      disabled={state.phase === 'syncing'}
                      onClick={() => void syncNow('retry')}
                    >
                      Sync now
                    </Button>
                  )}
                </div>
              )}
              {!lockSupported && <p>{signedInEmail}</p>}
              {lockSupported &&
                ['migration', 'failed'].includes(state.phase) &&
                !state.storageFull && (
                  <div className="inline">
                    <Button onClick={() => void syncNow('connect')}>
                      Connect device / download existing library
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void run(() => confirmSync('upload'))}
                    >
                      Confirm initial library upload
                    </Button>
                  </div>
                )}
              {lockSupported && state.phase === 'conflict' && (
                <div className="stack sync-decision">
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
                  <div className="inline">
                    <Button
                      variant="secondary"
                      onClick={() => void run(() => downloadRecoveryCopies(state.owner))}
                    >
                      Download both versions
                    </Button>
                    {(['local', 'remote'] as const).map((choice) => (
                      <Button
                        key={choice}
                        variant="secondary"
                        onClick={() => void run(() => confirmSync(choice))}
                      >
                        Use {choice} version
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {lockSupported &&
                state.message &&
                !(state.storageFull && state.phase !== 'conflict') && (
                  <p role="status">{state.message}</p>
                )}
              {/* Recovery tools, diagnostics and account management (v0.16.5). */}
              <SectionDisclosure
                title="Advanced options"
                summary="Recovery copies, diagnostics and sign-out"
              >
                <div className="stack">
                  <p className="muted">
                    Recovery copies are full versions of your library saved on this device before
                    synchronization replaces or compares data.
                  </p>
                  <div className="inline">
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void run(async () =>
                          downloadRecoveryCopies(
                            (await cloud?.auth.getSession())?.data.session?.user.id,
                          ),
                        )
                      }
                    >
                      Download recovery copies
                    </Button>
                    {removable && (
                      <Button variant="secondary" onClick={() => void run(removeOlderCopies)}>
                        Remove older recovery copies
                      </Button>
                    )}
                    {!!state.owner && (
                      <Button variant="secondary" onClick={() => setCleaning(true)}>
                        Free up space
                      </Button>
                    )}
                  </div>
                  {state.stage && <p className="muted">Sync stage: {state.stage}</p>}
                  <Button
                    variant="secondary"
                    disabled={!lockSupported}
                    onClick={() => void run(signOut)}
                  >
                    Sign out & clear this device
                  </Button>
                </div>
              </SectionDisclosure>
              {!!state.owner && (
                <RecoveryCleanup
                  owner={state.owner}
                  open={cleaning}
                  onClose={() => setCleaning(false)}
                  onFreed={(removed) => {
                    setCleaning(false);
                    notify(
                      `${removed} recovery ${removed === 1 ? 'copy' : 'copies'} removed. Synchronizing again.`,
                    );
                    void syncNow('retry');
                  }}
                />
              )}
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
          <p className="muted">
            Sync runs while Kotoba is open. Offline changes upload after reconnection.
          </p>
        </>
      )}
    </section>
  );
}
