import { cloud } from './client';
import { checkedSnapshot, snapshotDelta } from './snapshot';
import type { Backup } from '../transfer/files';
import type { Transport } from './engine';

let pulled: { revision: number; snapshot: Backup } | undefined;
export const transport: Transport = {
  async pull(fresh = false) {
    if (!cloud) throw new Error('Supabase is not configured.');
    const head = await cloud.from('learning_snapshots').select('revision').maybeSingle();
    if (head.error) throw head.error;
    if (!fresh && head.data && pulled?.revision === Number(head.data.revision)) return pulled;
    const { data, error } = await cloud
      .from('learning_snapshots')
      .select('revision,snapshot')
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      pulled = undefined;
      return { revision: 0, snapshot: null };
    }
    pulled = { revision: Number(data.revision), snapshot: checkedSnapshot(data.snapshot) };
    return pulled;
  },
  async push(revision, snapshot) {
    if (!cloud) throw new Error('Supabase is not configured.');
    const payload =
      pulled?.revision === revision ? snapshotDelta(pulled.snapshot, snapshot) : snapshot;
    const { data, error } = await cloud.rpc('save_learning_snapshot', {
      expected_revision: revision,
      payload,
    });
    if (error)
      throw new Error(
        error.code === '40001'
          ? 'Another device changed the server. Sync again to recover both versions.'
          : error.message,
      );
    pulled = { revision: Number(data), snapshot };
    return Number(data);
  },
};
