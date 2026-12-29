import { db } from '../db/database';
import { readSyncState, SyncEngine } from './engine';
import { RetryableSyncError } from './errors';
import type { SyncConfirmation, SyncAction, SyncProgress } from './job';
import { MAX_SYNC_BYTES, setSyncLimit } from './snapshot';
import { MAX_ACCOUNT_BYTES, RowEngine } from './rowEngine';
import { createRowRemote, type RowRemote } from './rowRemote';
import { createTransport } from './transport';

/**
 * Chooses how this device synchronizes (v0.17.7, D53). The service decides: until the row-level
 * functions exist there, every exchange is the whole-snapshot one of earlier releases. Once they
 * do, an account moves over after a synchronization that left both sides equal, and other devices
 * follow. Should the service return to snapshots, devices return with it.
 */
/** After a refused adoption the account stays on snapshots, which keep working, for this long. */
const ADOPTION_RETRY_MS = 6 * 3600_000;
const refusedKey = 'sync-adoption-refused';

export async function runSync(
  owner: string,
  action: SyncAction,
  confirmation: SyncConfirmation | undefined,
  { stage, current }: SyncProgress,
  remote: RowRemote = createRowRemote(owner),
) {
  const transport = createTransport(owner);
  const whole = new SyncEngine(transport, owner, stage, current);
  const rows = new RowEngine(remote, owner, stage, current);
  stage('Checking account binding');
  let state = await readSyncState();
  if (state && state.owner !== owner)
    throw new Error('This device belongs to another account. Sign out safely first.');
  const connecting = action === 'connect' || action === 'upload';
  if (!state && !connecting) return;
  stage('Reading remote library');
  let changes = await remote.pull(state?.revision ?? 0);
  const keepsRows = changes && changes.head.rows !== null;
  // The worker may have served a different account on its previous job.
  setSyncLimit(
    keepsRows || (changes && !changes.head.revision && !state) ? MAX_ACCOUNT_BYTES : MAX_SYNC_BYTES,
  );

  if (!state) {
    if (changes && (keepsRows || !changes.head.revision))
      return rows.connect(changes, action === 'upload', confirmation?.library);
    return whole.connect(action === 'upload', confirmation?.library);
  }
  if (action === 'upload')
    throw new Error('This device is already connected. Review the synchronization status.');

  if (state.rows && !keepsRows) {
    const snapshot = await transport.pull(false, state.revision);
    // A service that is only restarting must not send this device back.
    if (snapshot.revision <= state.revision)
      throw new RetryableSyncError(
        'The account is not available. Retrying; local data is preserved.',
        'server',
      );
    await rows.returnToSnapshots(state);
    state = (await readSyncState())!;
  } else if (!state.rows && keepsRows) {
    // An upload of the earlier engine that committed unnoticed is part of the account's rows.
    const since = state.revision;
    await rows.follow(state);
    state = (await readSyncState())!;
    if (state.revision !== since) changes = await remote.pull(state.revision);
    // The decision was about the earlier format; the versions are compared again.
    return rows.sync(changes!, true);
  }
  const resolving = action === 'local' || action === 'remote' || action === 'combine';
  const decision = [
    confirmation?.conflictRevision,
    confirmation?.library,
    confirmation?.choices,
  ] as const;
  if (state.rows) {
    if (resolving) return rows.resolve(changes!, action, ...decision);
    return rows.sync(changes!, action === 'retry');
  }
  if (resolving) await whole.resolve(action, ...decision);
  else await whole.sync(action === 'retry');

  // Both sides are equal now, so this is the moment to move the account to rows.
  state = (await readSyncState())!;
  if (!changes || !state.revision || state.conflict || !state.base) return;
  const refused = Number((await db.deviceState.get(refusedKey))?.value ?? 0);
  if (Date.now() - refused < ADOPTION_RETRY_MS) return;
  try {
    await rows.adopt(state);
    await db.deviceState.delete(refusedKey);
  } catch (error) {
    // Synchronization itself succeeded. A lost connection or another device simply tries again.
    if (!(error instanceof RetryableSyncError))
      await db.deviceState.put({ key: refusedKey, value: Date.now() });
    return;
  }
  await rows.sync((await remote.pull((await readSyncState())!.revision))!);
}
