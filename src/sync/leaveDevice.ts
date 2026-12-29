import Dexie from 'dexie';
import { DEVICE_TABLES } from '../db/changeLog';
import { db, initialize } from '../db/database';
import { resultsCache } from '../furigana/analyzer';
import { draftOutcome, readExamDrafts } from '../practice/examDrafts';
import { audioCache, resetNeuralRequests } from '../pronunciation/neural';
import { audioPrefetch } from '../pronunciation/prefetch';
import { cloud } from './client';
import { localLibrary, readSyncState, type SyncState } from './engine';
import { assertSyncAccount, syncNow } from './service';
import { localChanges } from './rowBase';
import { content, portableTables } from './snapshot';

/**
 * Leaving a device (v0.17.0, issue #22 decisions 44 and 46): signing out removes the account's
 * library from this device, and only after everything in it is confirmed in the account.
 */
const UNSAFE =
  'Some changes are not in your account yet, and signing out would lose them. Connect to the internet and choose Sync now, or resolve the open sync decision, then sign out.';

async function checkAccount(owner: string) {
  const { data, error } = await cloud!.auth.getSession();
  if (error) throw new Error('Unable to read authentication. Sign in again.');
  assertSyncAccount(data.session?.user.id, owner);
}
const uploaded = async (binding: SyncState) =>
  !binding.conflict &&
  (binding.rows
    ? !(await localChanges(binding, true)).changes.length
    : content(await localLibrary(binding.base)) === binding.base);
/** The library and everything derived from it; the change log names rows, not their content. */
async function clearLibrary() {
  for (const name of [...portableTables, ...DEVICE_TABLES])
    if (name !== 'changeLog') await db.table(name).clear();
}

/** An exam answer typed in a tab that closed before it was saved exists only in the journal. */
async function unsavedExamAnswer() {
  for (const session of await db.sessions.where('status').equals('active').toArray())
    if (
      session.exam &&
      readExamDrafts(session.id).some(
        (draft) => draftOutcome(draft, session.exam!.responses[draft.questionId]) === 'apply',
      )
    )
      return true;
  return false;
}

/** Synchronizes, then returns the binding whose library may be removed; throws when unsafe. */
export async function prepareSignOut(owner: string) {
  await syncNow('sync', { owner });
  if (await unsavedExamAnswer())
    throw new Error('An exam answer is not saved yet. Open the exam once, then sign out.');
  return navigator.locks.request('kotoba-sync', async () => {
    await checkAccount(owner);
    return db.transaction('r', db.tables, async () => {
      const binding = await readSyncState();
      if (binding && binding.owner !== owner)
        throw new Error('This device belongs to another account.');
      if (binding && !(await uploaded(binding))) throw new Error(UNSAFE);
      return binding;
    });
  });
}

/** Unsaved editor drafts, an activity's origin and other notes this tab keeps for the account. */
export function clearTabNotes() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (/^kotoba[-.]/.test(key) && key !== 'kotoba-tab') sessionStorage.removeItem(key);
  } catch {
    // Unavailable storage holds nothing.
  }
}
export function hasEditorDraft() {
  try {
    return Object.keys(sessionStorage).some((key) => key.startsWith('kotoba-editor-draft:'));
  } catch {
    return false;
  }
}

/**
 * Everything outside the library database that could show the account's words to the next person:
 * exam journals, the open folder, tab notes, recordings with their readable index, and analyzed
 * sentences. Every store is tried even when another is unavailable. Returns what stayed.
 */
export async function clearAccountCaches() {
  // No prepared or in-flight neural request outlives the account (v0.16.4).
  audioPrefetch.stop();
  resetNeuralRequests();
  clearTabNotes();
  try {
    for (const key of Object.keys(localStorage))
      if (
        key.startsWith('kotoba-exam-draft:') ||
        key === 'kotoba.packFolder' ||
        key === 'kotoba.kanaReview.skipped'
      )
        localStorage.removeItem(key);
  } catch {
    // Unavailable storage holds nothing.
  }
  const failed: string[] = [];
  try {
    await audioCache.clearAudio();
  } catch {
    // A damaged or blocked index still names what was played, so the whole store goes.
    await audioCache.delete().catch(() => failed.push('recordings'));
  }
  try {
    if (typeof caches !== 'undefined') await caches.delete(resultsCache);
  } catch {
    failed.push('sentence readings');
  }
  return failed;
}

/** Removes this device's copy after its account was deleted; there is nothing left to upload. */
export async function removeDeletedAccount(owner: string) {
  await navigator.locks.request('kotoba-sync', async () => {
    await db.transaction('rw', db.tables, async () => {
      const binding = await readSyncState();
      if (binding?.owner !== owner) return;
      await clearLibrary();
    });
    await clearAccountCaches();
    await initialize();
  });
}

/**
 * Removes the approved library and signs out. Runs while authenticated: a failed logout leaves an
 * empty device, never another account's data. Theme and shortcuts belong to the device and stay.
 */
export async function signOutAndClear(owner: string, approved: SyncState | undefined) {
  await navigator.locks.request('kotoba-sync', async () => {
    await checkAccount(owner);
    const own = await db.settings.get('user');
    await db.transaction('rw', db.tables, async () => {
      const binding = await readSyncState();
      if (
        binding?.owner !== approved?.owner ||
        binding?.revision !== approved?.revision ||
        binding?.base !== approved?.base
      )
        throw new Error('Synchronization changed. Review sign-out again.');
      if (!binding) return; // An unconnected library does not belong to the signed-in account.
      if (!(await uploaded(binding))) throw new Error(UNSAFE);
      await Dexie.waitFor(checkAccount(owner));
      await clearLibrary();
    });
    const failed = approved ? await clearAccountCaches() : [];
    await checkAccount(owner);
    const { error } = await cloud!.auth.signOut({ scope: 'local' });
    if (error) throw error;
    await initialize();
    if (approved && own)
      await db.settings.update('user', { theme: own.theme, shortcuts: own.shortcuts });
    if (failed.length)
      throw new Error(
        `Signed out and removed your library, but cached ${failed.join(' and ')} could not be removed. Clear this site’s data in the browser.`,
      );
    location.reload();
  });
}
