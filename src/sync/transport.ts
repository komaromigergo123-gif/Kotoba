import { cloud, takeRetryAfter } from './client';
import { readSession } from './session';
import { checkRefresh, RetryableSyncError, retryableStatuses } from './errors';
import { checkedSnapshot, snapshotDelta } from './snapshot';
import type { Backup } from '../backup/snapshot';
import type { AcknowledgedBase, Transport } from './engine';
import { generationOf } from '../study/generation';

let pulled: { revision: number; snapshot: Backup } | undefined;
export async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
let owner: string | undefined;
/**
 * Confirms the expected owner and returns the Authorization header for one remote operation
 * (A39). Pinning the checked token means a session switch after this check cannot make the
 * request run as another account: the client only adds its current token when none is set.
 */
export async function checkOwner(expectedOwner: string) {
  const result = await readSession();
  checkRefresh(result.error);
  if (result.error || !result.data.session || result.data.session.user.is_anonymous)
    throw new Error('Authentication expired. Sign in again before synchronizing.');
  if (result.data.session.user.id !== expectedOwner)
    throw new Error('Account changed during synchronization. Retry with the original account.');
  if (owner !== result.data.session.user.id) pulled = undefined;
  owner = result.data.session.user.id;
  return `Bearer ${result.data.session.access_token}`;
}
/**
 * The server content a delta for `revision` is built against: this module's download or upload,
 * else the persisted acknowledgement (AUD-02). The acknowledged content equals the server's
 * content at that revision (receipts and readback, A39), and the server applies the delta only at
 * that revision and only to the same format version; the version is known only when recorded.
 */
function deltaBase(revision: number, acknowledged?: AcknowledgedBase) {
  if (pulled?.revision === revision)
    return { version: pulled.snapshot.version, snapshot: pulled.snapshot };
  if (acknowledged?.revision !== revision || acknowledged.version === undefined) return undefined;
  if (!acknowledged.content) return undefined;
  return {
    version: acknowledged.version,
    snapshot: JSON.parse(acknowledged.content) as Backup,
  };
}
export function remoteError(error: { code?: string }, status: number, operation: string) {
  const code = error.code && /^[A-Z0-9_]{1,20}$/.test(error.code) ? error.code : 'unknown';
  // The server's writer barriers refuse an older format with this code (A37, D11).
  if (code === '0A000')
    return new Error('Update Kotoba before synchronizing. Local data is preserved.');
  if (code === '40001')
    return new RetryableSyncError(
      'Another device changed the server. Synchronizing again.',
      'contention',
    );
  if (status === 0)
    return new RetryableSyncError(
      `Remote ${operation} could not reach the server. Retrying; local data is preserved.`,
      'network',
    );
  if (retryableStatuses.includes(status))
    return new RetryableSyncError(
      `Remote ${operation} failed (status ${status}). Retrying; local data is preserved.`,
      'server',
      takeRetryAfter(),
    );
  return new Error(
    `Remote ${operation} failed (code ${code}). Check network and account access; local data is preserved.`,
  );
}
export const createTransport = (expectedOwner: string): Transport => ({
  async verify() {
    await checkOwner(expectedOwner);
  },
  async pull(fresh = false, knownRevision?: number) {
    if (!cloud) throw new Error('Supabase is not configured.');
    const head = await cloud
      .from('learning_snapshots')
      .select('revision')
      .setHeader('Authorization', await checkOwner(expectedOwner))
      .maybeSingle();
    if (head.error) throw remoteError(head.error, head.status, 'revision read');
    // The durable, owner-checked acknowledgement survives reloads. A matching
    // server revision needs no snapshot; changed revisions still download/validate.
    if (!fresh && head.data && knownRevision === Number(head.data.revision))
      return { revision: knownRevision, snapshot: null };
    if (!fresh && head.data && pulled?.revision === Number(head.data.revision)) return pulled;
    const { data, error, status } = await cloud
      .from('learning_snapshots')
      .select('revision,snapshot')
      .setHeader('Authorization', await checkOwner(expectedOwner))
      .maybeSingle();
    if (error) throw remoteError(error, status, 'snapshot read');
    if (!data) {
      pulled = undefined;
      return { revision: 0, snapshot: null };
    }
    pulled = { revision: Number(data.revision), snapshot: checkedSnapshot(data.snapshot) };
    return pulled;
  },
  async receipt(operationId) {
    if (!cloud) throw new Error('Supabase is not configured.');
    const { data, error, status } = await cloud
      .from('learning_snapshot_receipts')
      .select('revision,content_hash')
      .eq('operation_id', operationId)
      .setHeader('Authorization', await checkOwner(expectedOwner))
      .maybeSingle();
    if (error) throw remoteError(error, status, 'receipt read');
    return data ? { revision: Number(data.revision), hash: String(data.content_hash) } : null;
  },
  async push(revision, snapshot, generation, operation, acknowledged) {
    if (!cloud) throw new Error('Supabase is not configured.');
    const authorization = await checkOwner(expectedOwner);
    // A study-time replacement is always a full snapshot that names the generation it replaces;
    // protocol adoption (an older stored format) is a full snapshot too.
    const replace = generationOf(snapshot) !== generation;
    const base = deltaBase(revision, acknowledged);
    const payload =
      !replace &&
      base &&
      base.version === snapshot.version &&
      generationOf(base.snapshot) === generation
        ? snapshotDelta(base.snapshot, snapshot)
        : snapshot;
    // The server hashes these exact bytes and binds the receipt to them, so the hash is recorded
    // before dispatch and a committed operation can later be recognized (A39).
    const text = JSON.stringify(payload);
    const hash = await sha256(text);
    await operation?.record(hash);
    const { data, error, status } = await cloud
      .rpc('save_learning_snapshot_v16', {
        expected_revision: revision,
        payload_text: text,
        expected_generation: generation,
        replace_generation: replace,
        operation_id: operation?.id ?? null,
        content_hash: hash,
      })
      .setHeader('Authorization', authorization);
    if (error?.code === 'PGRST202' || error?.code === '42883')
      throw new Error(
        'Apply the Kotoba v0.14.7 Supabase migration before syncing. Local data is preserved.',
      );
    if (error) throw remoteError(error, status, 'upload');
    pulled = { revision: Number(data), snapshot };
    return Number(data);
  },
});
