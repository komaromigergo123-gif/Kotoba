import Dexie from 'dexie';
import { cloud } from './client';
import { SyncEngine, readSyncState } from './engine';
import { createTransport } from './transport';
import { portableTables } from './snapshot';
import { content } from './snapshot';
import { createBackup } from '../transfer/files';
import { ZodError } from 'zod';
import { timed } from '../app/startup';

let status = {
  phase: 'disconnected',
  message: '',
  owner: '',
  email: '',
  lastSuccess: '',
  stage: '',
};
const listeners = new Set<() => void>();
function update(change: Partial<typeof status>) {
  status = { ...status, ...change };
  listeners.forEach((f) => f());
}
export const syncSnapshot = () => status;
export const subscribeSync = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
export function assertSyncAccount(actualOwner: string | undefined, expectedOwner: string) {
  if (actualOwner !== expectedOwner) throw new Error('Account changed. Review the action again.');
}

type SyncConfirmation = { owner: string; library?: string; conflictRevision?: number };
let running: Promise<void> | undefined;
export async function syncNow(
  action: 'sync' | 'retry' | 'connect' | 'upload' | 'local' | 'remote' = 'sync',
  confirmation?: SyncConfirmation,
) {
  if (!cloud) return;
  const client = cloud;
  if (running) {
    const previous = running;
    await previous;
    if (action === 'sync') return;
    return syncNow(action, confirmation);
  }
  // Background checks must not erase an unresolved explicit-action failure.
  if (action === 'sync' && status.phase === 'failed') return;
  running = (async () => {
    try {
      if (!navigator.onLine) {
        update({ phase: 'offline' });
        return;
      }
      if (!navigator.locks)
        throw new Error(
          'Safe synchronization requires browser Web Locks support. Update this browser.',
        );
      await navigator.locks.request('kotoba-sync', async () => {
        update({ stage: 'Checking authentication' });
        const {
          data: { session },
          error: authError,
        } = await timed('authentication', () => client.auth.getSession());
        if (authError) throw new Error('Unable to read authentication. Sign in again.');
        if (confirmation) assertSyncAccount(session?.user.id, confirmation.owner);
        if (!session) {
          update({ phase: 'disconnected', owner: '', email: '', message: '', stage: '' });
          return;
        }
        if (session.user.is_anonymous || !session.user.email)
          throw new Error('Email/password authentication is required. Sign in with your email.');
        update({
          owner: session.user.id,
          email: session.user.email,
          phase: 'syncing',
          message: '',
        });
        const engine = new SyncEngine(createTransport(session.user.id), session.user.id, (stage) =>
          update({ stage }),
        );
        if (action === 'connect' || action === 'upload')
          await engine.connect(action === 'upload', confirmation?.library);
        else if (action === 'local' || action === 'remote')
          await engine.resolve(action, confirmation?.conflictRevision, confirmation?.library);
        else await timed('background-sync', () => engine.sync());
        const state = await readSyncState();
        if (state?.owner !== session.user.id) {
          update({
            phase: 'migration',
            message: 'Connect this device to begin synchronization.',
            stage: '',
          });
          return;
        }
        const pending = content(await createBackup()) !== state.base;
        update({
          phase: state.conflict ? 'conflict' : pending ? 'pending' : 'synced',
          lastSuccess: state.lastSuccess ?? '',
          stage: '',
        });
        if (pending && !state.conflict) setTimeout(() => void syncNow(), 2500);
      });
    } catch (error) {
      const state = await readSyncState().catch(() => undefined);
      update({
        phase: state?.conflict ? 'conflict' : 'failed',
        message:
          error instanceof ZodError
            ? `Backup validation failed: ${error.issues
                .slice(0, 5)
                .map((i) => {
                  const table = portableTables.find((name) => name === i.path[0]) ?? 'backup';
                  const indices = i.path
                    .filter((p) => typeof p === 'number')
                    .map((p) => `[${p}]`)
                    .join('');
                  return `${table}${indices} (${i.code})`;
                })
                .join(
                  '; ',
                )}. Export a backup and report these record positions; local data is preserved.`
            : error instanceof Error
              ? error.message
              : 'Synchronization failed. Local data is preserved. Retry in Settings.',
      });
    }
  })().finally(() => {
    running = undefined;
  });
  return running;
}
let started = false;
export function startSync() {
  if (started || !cloud) return;
  started = true;
  let timer: ReturnType<typeof setTimeout>;
  Dexie.on('storagemutated', (parts) => {
    if (
      !Object.keys(parts).some((key) =>
        portableTables.some((name) => name !== 'studyTime' && key.includes(`/${name}/`)),
      )
    )
      return;
    if (!['failed', 'migration', 'conflict', 'syncing'].includes(status.phase))
      update({ phase: navigator.onLine ? 'pending' : 'offline' });
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 2500);
  });
  window.addEventListener('online', () => void syncNow());
  window.addEventListener('offline', () => {
    if (status.phase !== 'failed') update({ phase: 'offline' });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void syncNow();
  });
  cloud.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT')
      update({ phase: 'disconnected', owner: '', email: '', message: '', stage: '' });
    setTimeout(() => void syncNow(), 0);
  });
  setInterval(() => {
    if (!document.hidden) void syncNow();
  }, 30000);
  void syncNow();
}
