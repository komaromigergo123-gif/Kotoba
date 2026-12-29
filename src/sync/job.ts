import { hasPendingChanges, readSyncState } from './engine';
import type { Choices } from './merge';
import { runSync } from './router';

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
  progress: SyncProgress,
): Promise<SyncSummary> {
  await runSync(owner, action, confirmation, progress);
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
