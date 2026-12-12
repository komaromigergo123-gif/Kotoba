import { createHash } from 'node:crypto';
import { it } from 'vitest';
import { db, initialize } from '../db/database';
import type { Backup } from '../backup/snapshot';
import type { Transport } from './engine';
import { expiredExamAcrossDevices, sectionedExamAcrossDevices } from './examSyncScenario';

// D14 review: an interrupted sectioned exam across two devices through the synchronization engine,
// against an in-memory server with the revision precondition (the hosted test runs the same steps).
it('carries an interrupted sectioned exam between devices and submits it exactly once', async () => {
  let remote: { revision: number; snapshot: Backup | null } = { revision: 0, snapshot: null };
  const receipts = new Map<string, { revision: number; hash: string }>();
  const transport: Transport = {
    receipt: async (id) => receipts.get(id) ?? null,
    pull: async () => structuredClone(remote),
    push: async (revision, snapshot, _generation, operation) => {
      const hash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
      await operation?.record(hash);
      if (revision !== remote.revision) throw new Error('Revision conflict');
      remote = { revision: revision + 1, snapshot: structuredClone(snapshot) };
      if (operation) receipts.set(operation.id, { revision: remote.revision, hash });
      return remote.revision;
    },
  };
  const devices = {
    transport: () => transport,
    owner: 'owner',
    fresh: async () => {
      db.close();
      await db.delete();
      await db.open();
      await initialize();
    },
    stored: async () =>
      remote.snapshot ? { revision: remote.revision, snapshot: remote.snapshot } : undefined,
  };
  await sectionedExamAcrossDevices(devices);
  // v0.14.7 (D20): a retake on the same account runs out on the other device.
  await expiredExamAcrossDevices(devices);
});
