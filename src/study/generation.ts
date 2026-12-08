import { db } from '../db/database';

/**
 * Study-time ledger generation (A37). A portable metadata row identifies the ledger a study-time
 * row belongs to. Its absence is the initial generation of every legacy ledger, so libraries
 * without a reset or replacement keep byte-identical synchronization content. A study-time reset
 * or full-library replacement writes a fresh generation in the same transaction as the ledger
 * change; rows of different generations are never merged automatically.
 */
export const GENERATION_KEY = 'study-time-generation';

/** null is the initial (legacy, unmarked) generation. */
export type Generation = string | null;

export const generationOf = (b: { metadata: { key: string; value: string }[] }): Generation =>
  b.metadata.find((row) => row.key === GENERATION_KEY)?.value ?? null;

/**
 * Generation of an acknowledged canonical content string (sync base). Canonical JSON writes the
 * marker row exactly like this, and a quote inside any string value is escaped, so only a real
 * metadata row can match.
 */
export function generationOfContent(content: string): Generation {
  return /\{"key":"study-time-generation","value":"([^"\\]*)"\}/.exec(content)?.[1] ?? null;
}

export const freshGeneration = () => ({ key: GENERATION_KEY, value: crypto.randomUUID() });

/** Reads the current generation; call inside a transaction that includes `metadata`. */
export const readGeneration = async (): Promise<Generation> =>
  (await db.metadata.get(GENERATION_KEY))?.value ?? null;

/** Returns a library copy published behind a fresh generation, keeping its own ledger rows. */
export function withFreshGeneration<T extends { metadata: { key: string; value: string }[] }>(
  b: T,
): T {
  return {
    ...b,
    metadata: [...b.metadata.filter((row) => row.key !== GENERATION_KEY), freshGeneration()],
  };
}

export class StaleGenerationError extends Error {
  constructor(readonly current: Generation) {
    super('Study time was reset or replaced. Pending study time from before was discarded.');
    this.name = 'StaleGenerationError';
  }
}
