import { db } from '../db/database';
import { createBackup, validateBackup, type Backup } from '../transfer/files';
import { checkedSnapshot, content, isEmpty, portableTables } from './snapshot';

export type Remote = { revision: number; snapshot: Backup | null };
export interface Transport {
  pull(fresh?: boolean, knownRevision?: number): Promise<Remote>;
  push(revision: number, snapshot: Backup): Promise<number>;
}
export interface SyncState {
  owner: string;
  revision: number;
  base: string;
  lastSuccess?: string;
  conflict?: Remote;
}
const stateKey = 'sync-state';
export const readSyncState = async () =>
  (await db.deviceState.get(stateKey))?.value as SyncState | undefined;
const writeState = async (state: SyncState) => {
  await db.deviceState.put({ key: stateKey, value: state });
};
export async function rememberRecovery(label: string, snapshot: Backup, owner: string) {
  await db.deviceState.put({
    key: `sync-recovery-${label}-${crypto.randomUUID()}`,
    value: { owner, snapshot },
  });
}
/** All replacements recheck the complete local state under an IndexedDB write lock. */
async function apply(snapshot: Backup, expected: string, state: SyncState) {
  const b = checkedSnapshot(snapshot);
  await db.transaction('rw', db.tables, async () => {
    if (content(await createBackup()) !== expected)
      throw new Error('Local data changed during synchronization. Retrying safely.');
    const settings = await db.settings.get('user');
    for (const name of portableTables) await db.table(name).clear();
    for (const name of portableTables) await db.table(name).bulkPut(b[name]);
    const incoming = await db.settings.get('user');
    if (incoming && settings)
      await db.settings.update('user', {
        automaticBackups: settings.automaticBackups,
        pronunciation: incoming.pronunciation
          ? { ...incoming.pronunciation, voiceURI: settings.pronunciation?.voiceURI ?? '' }
          : undefined,
      });
    await writeState(state);
  });
}
export class SyncEngine {
  constructor(
    private transport: Transport,
    private owner: string,
    private stage: (stage: string) => void = () => {},
  ) {}
  private async state() {
    const state = await readSyncState();
    if (state && state.owner !== this.owner)
      throw new Error('This device belongs to another account. Sign out safely first.');
    return state;
  }
  /** Explicit first connection; never uploads a populated desktop implicitly. */
  async connect(confirmUpload = false) {
    this.stage('Checking account binding');
    if (await this.state()) return this.sync();
    this.stage('Creating local recovery snapshot');
    const local = await createBackup();
    this.stage('Reading remote library');
    const remote = await this.transport.pull();
    if (remote.snapshot) checkedSnapshot(remote.snapshot);
    this.stage('Saving local recovery copy');
    await rememberRecovery('migration', local, this.owner);
    if (remote.snapshot && isEmpty(local)) {
      await apply(remote.snapshot, content(local), {
        owner: this.owner,
        revision: remote.revision,
        base: content(remote.snapshot),
        lastSuccess: new Date().toISOString(),
      });
    } else if (remote.snapshot) {
      await rememberRecovery('remote-conflict', remote.snapshot, this.owner);
      await writeState({
        owner: this.owner,
        revision: remote.revision,
        base: '',
        conflict: remote,
      });
    } else {
      if (!confirmUpload)
        throw new Error(
          'A recovery copy is saved on this device. Confirm initial upload to connect this library.',
        );
      this.stage('Validating local backup');
      const snapshot = checkedSnapshot(local);
      this.stage('Uploading initial library');
      const revision = await this.transport.push(remote.revision, snapshot);
      this.stage('Verifying remote readback');
      const verified = await this.transport.pull(true);
      if (
        verified.revision !== revision ||
        !verified.snapshot ||
        content(verified.snapshot) !== content(snapshot)
      )
        throw new Error(
          'Remote verification failed. Local data is preserved; reconnect to recover.',
        );
      await writeState({
        owner: this.owner,
        revision,
        base: content(snapshot),
        lastSuccess: new Date().toISOString(),
      });
    }
  }
  async sync() {
    this.stage('Checking account binding');
    const state = await this.state();
    if (!state) return;
    if (state.conflict)
      throw new Error('Conflicting changes are preserved. Resolve them in Settings.');
    this.stage('Reading local library');
    const local = await createBackup();
    const localContent = content(local);
    this.stage('Reading remote library');
    const remote = await this.transport.pull(false, state.revision);
    if (remote.snapshot) checkedSnapshot(remote.snapshot);
    if (
      remote.revision < state.revision ||
      (remote.revision !== state.revision && remote.revision > 0 && !remote.snapshot)
    )
      throw new Error('Unexpected server revision. Local data preserved.');
    if (remote.revision !== state.revision) {
      if (remote.snapshot && content(remote.snapshot) === localContent) {
        await writeState({
          ...state,
          revision: remote.revision,
          base: localContent,
          lastSuccess: new Date().toISOString(),
        });
      } else if (localContent !== state.base) {
        await rememberRecovery('local-conflict', local, this.owner);
        if (remote.snapshot) await rememberRecovery('remote-conflict', remote.snapshot, this.owner);
        await writeState({ ...state, conflict: remote });
        throw new Error('Conflicting offline changes. Both versions are preserved in Settings.');
      } else if (remote.snapshot) {
        await apply(remote.snapshot, localContent, {
          ...state,
          revision: remote.revision,
          base: content(remote.snapshot),
          lastSuccess: new Date().toISOString(),
        });
      }
      return;
    }
    if (localContent !== state.base) {
      this.stage('Validating and uploading changes');
      const revision = await this.transport.push(state.revision, checkedSnapshot(local));
      // Acknowledges exactly the sent snapshot. Later edits remain pending across restarts.
      await writeState({
        ...state,
        revision,
        base: localContent,
        lastSuccess: new Date().toISOString(),
      });
    } else await writeState({ ...state, lastSuccess: new Date().toISOString() });
  }
  /** Both versions remain downloadable. Selection is an explicit replacement, never a merge guess. */
  async resolve(choice: 'local' | 'remote') {
    this.stage('Resolving preserved conflict');
    const state = await this.state();
    if (!state?.conflict) return;
    const remote = await this.transport.pull();
    const local = await createBackup();
    await rememberRecovery('local-conflict', local, this.owner);
    if (remote.snapshot) {
      validateBackup(remote.snapshot);
      await rememberRecovery('remote-conflict', remote.snapshot, this.owner);
    }
    if (choice === 'remote' && remote.snapshot) {
      await apply(remote.snapshot, content(local), {
        owner: this.owner,
        revision: remote.revision,
        base: content(remote.snapshot),
        lastSuccess: new Date().toISOString(),
      });
    } else if (choice === 'local') {
      const revision = await this.transport.push(remote.revision, checkedSnapshot(local));
      await writeState({
        owner: this.owner,
        revision,
        base: content(local),
        lastSuccess: new Date().toISOString(),
      });
    }
  }
}
