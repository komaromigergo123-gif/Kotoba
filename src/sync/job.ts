import { SyncEngine, hasPendingChanges, readSyncState } from './engine';
import type { Choices } from './merge';
import { selectTransport } from './rowTransport';

export type SyncAction = 'sync' | 'retry' | 'connect' | 'upload' | 'local' | 'remote' | 'combine';
export type SyncConfirmation = {
  owner: string;
  library?: string;
  conflictRevision?: number;
  choices?: Choices;
};
export type SyncJob = { owner: string; action: SyncAction; confirmation?: SyncConfirmation };
/** What the page needs afterwards; the acknowledged library itself stays where the job ran. */
export type SyncSummary = {
  owner?: string;
  conflict: boolean;
  pending: boolean;
  lastSuccess?: string;
  bytes?: number;
};
export type SyncProgress = {
  stage: (stage: string) => void;
  /** The account holds nothing newer than this device. */
  current: () => void;
};

/** One synchronization, in the sync worker or, without one, in the page. */
export async function runSyncJob(
  { owner, action, confirmation }: SyncJob,
  { stage, current }: SyncProgress,
): Promise<SyncSummary> {
  const engine = new SyncEngine(await selectTransport(owner), owner, stage, current);
  if (action === 'connect' || action === 'upload')
    await engine.connect(action === 'upload', confirmation?.library);
  else if (action === 'local' || action === 'remote' || action === 'combine')
    await engine.resolve(
      action,
      confirmation?.conflictRevision,
      confirmation?.library,
      confirmation?.choices,
    );
  else await engine.sync(action === 'retry');
  return syncSummary(owner);
}
/** The stored state of this device; whether changes wait is read only for `owner`. */
export async function syncSummary(owner?: string): Promise<SyncSummary> {
  const state = await readSyncState();
  return {
    owner: state?.owner,
    conflict: !!state?.conflict,
    pending: !!state && state.owner === owner && (await hasPendingChanges(state)),
    lastSuccess: state?.lastSuccess,
    bytes: state?.bytes,
  };
}
