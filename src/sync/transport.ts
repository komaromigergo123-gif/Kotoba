import { cloud } from './client';
import { checkedSnapshot, snapshotDelta } from './snapshot';
import type { Backup } from '../transfer/files';
import type { Transport } from './engine';
import { generationOf } from '../study/generation';

let pulled: { revision: number; snapshot: Backup } | undefined;
let owner: string | undefined;
async function checkOwner(expectedOwner: string) {
  const result = await cloud!.auth.getSession();
  if (result.error || !result.data.session || result.data.session.user.is_anonymous)
    throw new Error('Authentication expired. Sign in again before synchronizing.');
  if (result.data.session.user.id !== expectedOwner)
    throw new Error('Account changed during synchronization. Retry with the original account.');
  if (owner !== result.data.session.user.id) pulled = undefined;
  owner = result.data.session.user.id;
}
function remoteError(error: { code?: string }, operation: string) {
  const code = error.code && /^[A-Z0-9_]{1,20}$/.test(error.code) ? error.code : 'unknown';
  return new Error(
    code === '40001'
      ? 'Another device changed the server. Sync again to recover both versions.'
      : `Remote ${operation} failed (code ${code}). Check network and account access; local data is preserved.`,
  );
}
export const createTransport = (expectedOwner: string): Transport => ({
  async pull(fresh = false, knownRevision?: number) {
    if (!cloud) throw new Error('Supabase is not configured.');
    await checkOwner(expectedOwner);
    const head = await cloud.from('learning_snapshots').select('revision').maybeSingle();
    if (head.error) throw remoteError(head.error, 'revision read');
    if (!fresh && head.data && pulled?.revision === Number(head.data.revision)) return pulled;
    // The durable, owner-checked acknowledgement survives reloads. A matching
    // server revision needs no snapshot; changed revisions still download/validate.
    if (!fresh && head.data && knownRevision === Number(head.data.revision))
      return { revision: knownRevision, snapshot: null };
    const { data, error } = await cloud
      .from('learning_snapshots')
      .select('revision,snapshot')
      .maybeSingle();
    if (error) throw remoteError(error, 'snapshot read');
    if (!data) {
      pulled = undefined;
      return { revision: 0, snapshot: null };
    }
    pulled = { revision: Number(data.revision), snapshot: checkedSnapshot(data.snapshot) };
    return pulled;
  },
  async push(revision, snapshot, generation) {
    if (!cloud) throw new Error('Supabase is not configured.');
    await checkOwner(expectedOwner);
    // A study-time replacement is always a full snapshot that names the generation it replaces;
    // protocol adoption (an older stored format) is a full snapshot too.
    const replace = generationOf(snapshot) !== generation;
    const payload =
      !replace &&
      pulled?.revision === revision &&
      pulled.snapshot.version === snapshot.version &&
      generationOf(pulled.snapshot) === generation
        ? snapshotDelta(pulled.snapshot, snapshot)
        : snapshot;
    const { data, error } = await cloud.rpc('save_learning_snapshot_v13', {
      expected_revision: revision,
      payload,
      expected_generation: generation,
      replace_generation: replace,
    });
    if (error?.code === 'PGRST202' || error?.code === '42883')
      throw new Error(
        'Apply the Kotoba v0.14.0 Supabase migration before syncing. Local data is preserved.',
      );
    if (error) throw remoteError(error, 'upload');
    pulled = { revision: Number(data), snapshot };
    return Number(data);
  },
});
