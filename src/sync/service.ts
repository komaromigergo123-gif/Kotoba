import Dexie from 'dexie';
import { cloud } from './client';
import { SyncEngine, readSyncState } from './engine';
import { transport } from './transport';
import { portableTables } from './snapshot';
import { content } from './snapshot';
import { createBackup } from '../transfer/files';

let status = { phase: 'disconnected', message: '', email: '', lastSuccess: '' };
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
let running: Promise<void> | undefined;
export async function syncNow(action: 'sync' | 'connect' | 'upload' | 'local' | 'remote' = 'sync') {
  if (!cloud) return;
  const client = cloud;
  if (running) return running;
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
        const {
          data: { session },
        } = await client.auth.getSession();
        if (!session) {
          update({ phase: 'disconnected', email: '' });
          return;
        }
        update({ email: session.user.email ?? '', phase: 'syncing', message: '' });
        const engine = new SyncEngine(transport, session.user.id);
        if (action === 'connect' || action === 'upload') await engine.connect(action === 'upload');
        else if (action === 'local' || action === 'remote') await engine.resolve(action);
        else await engine.sync();
        const state = await readSyncState();
        if (state?.owner !== session.user.id) {
          update({ phase: 'migration', message: 'Connect this device to begin synchronization.' });
          return;
        }
        const pending = content(await createBackup()) !== state.base;
        update({
          phase: state.conflict ? 'conflict' : pending ? 'pending' : 'synced',
          lastSuccess: state.lastSuccess ?? '',
        });
        if (pending && !state.conflict) setTimeout(() => void syncNow(), 2500);
      });
    } catch (error) {
      const state = await readSyncState();
      update({
        phase: state?.conflict ? 'conflict' : 'failed',
        message: error instanceof Error ? error.message : String(error),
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
    if (!Object.keys(parts).some((key) => portableTables.some((name) => key.includes(`/${name}/`))))
      return;
    update({ phase: navigator.onLine ? 'pending' : 'offline' });
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 2500);
  });
  window.addEventListener('online', () => void syncNow());
  window.addEventListener('offline', () => update({ phase: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void syncNow();
  });
  cloud.auth.onAuthStateChange(() => {
    setTimeout(() => void syncNow(), 0);
  });
  setInterval(() => {
    if (!document.hidden) void syncNow();
  }, 30000);
  void syncNow();
}
