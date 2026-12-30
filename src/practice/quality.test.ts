import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  eligibleIndependent,
  type Session,
  plannedCount,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { startSession, submitAnswer, advance, revealReading } from './engine';
import { recordAudioAssistance } from '../pronunciation/assistance';
import { undoAnswer, undoScope } from './undo';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { guidedFixture } from '../guided/fixture';
import {
  startLearning,
  revealIntroduction,
  rateIntroduction,
  syncLearning,
  saveGuidedPreferences,
} from '../guided/service';
import { savePracticeWord } from './editing';
import { captureCandidates, saveCapture } from '../capture/service';
import {
  actionLabel,
  answerInputBinding,
  bindings,
  exerciseShortcutLabel,
  conflictingActions,
  defaultShortcuts,
  shortcutConflicts,
  shortcutLabel,
} from './shortcutPolicy';
import { usefulExplanation } from './VocabularyFeedback';

const starter = starterWords();
const options = { hint: false, durationMs: 20 };
const config = { ...defaultConfig, adaptive: false, maxRetries: 0, count: 2 };
const current = async (s: Session) => (await db.sessions.get(s.id))!;
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await db.words.bulkPut(starter.slice(0, 8).map((w) => ({ ...w, packIds: [] })));
});

describe('single-step transactional correction', () => {
  it.each(['reading', 'audio'] as const)(
    'disables the previous undo after a next-question %s interaction without erasing evidence',
    async (kind) => {
      // F02: option audio for English → Japanese choice is assistance. A reading reveal on a
      // meaning prompt is not (A26) but, as before, it changes the session and closes Undo.
      const exercise = kind === 'reading' ? 'ja-en-type' : 'en-ja-choice';
      const s = await startSession({ ...config, exercises: [exercise] });
      const first = s.questions[0];
      const answerOf = (q: typeof first) =>
        exercise === 'en-ja-choice' ? q.targets[0].id : q.expected[0];
      await submitAnswer(s.id, first.targets[0].id, answerOf(first), options);
      await advance(s.id);
      const next = (await current(s)).questions[1];
      if (kind === 'reading') await revealReading(s.id, next.id, next.targets[0].id);
      else await recordAudioAssistance(s.id, next.id, next.targets[0].id, 'option');
      expect(await undoAnswer('practice')).toBe(false);
      expect(await db.attempts.count()).toBe(1);
      const answer = await submitAnswer(s.id, next.targets[0].id, answerOf(next), options);
      expect(answer?.result).toBe('correct');
      expect(eligibleIndependent(answer!)).toBe(kind === 'reading');
    },
  );
  it('keeps the previous undo after pronouncing a meaning recall prompt (F02)', async () => {
    const s = await startSession({ ...config, exercises: ['ja-en-type'] });
    const first = s.questions[0];
    await submitAnswer(s.id, first.targets[0].id, first.expected[0], options);
    await advance(s.id);
    const next = (await current(s)).questions[1];
    await recordAudioAssistance(s.id, next.id, next.targets[0].id, 'word');
    expect(await undoAnswer('practice')).toBe(true);
    expect(await db.attempts.count()).toBe(0);
  });
  it('reverses typed failure, retry generation and adaptive next question; replacement is initial evidence', async () => {
    const s = await startSession({ ...config, count: 8, maxRetries: 1, exercises: ['ja-en-type'] });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, 'wrong', options);
    expect((await current(s)).questions.length).toBe(9);
    await advance(s.id);
    expect(await undoAnswer(undoScope(s))).toBe(true);
    const restored = await current(s);
    expect(restored.questions).toEqual(s.questions);
    expect(restored.index).toBe(0);
    expect(await db.attempts.count()).toBe(0);
    expect(await db.corrections.count()).toBe(1);
    expect(await undoAnswer(undoScope(s))).toBe(false);
    const replacement = await submitAnswer(s.id, q.targets[0].id, q.expected[0], {
      ...options,
      revision: restored.revision,
    });
    expect(eligibleIndependent(replacement!)).toBe(true);
  });
  it('undoes final mental rating after backup restore, preserving reveal and excluding the audit from statistics', async () => {
    const s = await startSession({ ...config, count: 1, exercises: ['mental'] });
    const q = s.questions[0];
    await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    await submitAnswer(s.id, q.targets[0].id, '', { ...options, assessment: 'knew' });
    expect((await current(s)).status).toBe('completed');
    await restoreBackup(await createBackup());
    expect(await undoAnswer('practice')).toBe(true);
    expect((await current(s)).status).toBe('active');
    expect((await current(s)).mentalRevealedIds).toEqual([q.id]);
    await submitAnswer(s.id, q.targets[0].id, '', { ...options, assessment: 'did-not-know' });
    expect((await db.attempts.toArray()).map((a) => a.assessment)).toEqual(['did-not-know']);
    expect(validateBackup(await createBackup()).corrections).toHaveLength(1);
  });
  it('reverses only the last matching pair and retains earlier pairs', async () => {
    const s = await startSession({ ...config, count: 4, exercises: ['matching'] });
    const q = s.questions[0];
    for (const w of q.targets.slice(0, 2)) await submitAnswer(s.id, w.id, w.id, options);
    expect(await undoAnswer('practice')).toBe(true);
    expect((await current(s)).resolved).toEqual([q.targets[0].id]);
    expect(await db.attempts.count()).toBe(1);
    expect((await current(s)).matchingResults?.[q.targets[1].id]).toBeUndefined();
  });
  it.each(['ja-en-choice', 'reading', 'context-meaning', 'sentence-completion'] as const)(
    'undoes %s without changing historical snapshots',
    async (exercise) => {
      const f = guidedFixture(5, false);
      await db.words.bulkPut(f.words);
      await db.packs.bulkPut(f.packs);
      await db.examples.bulkPut(f.examples);
      const s = await startSession({ ...config, count: 1, exercises: [exercise] });
      const q = s.questions[0];
      await submitAnswer(
        s.id,
        q.targets[0].id,
        q.choices.length ? q.targets[0].id : q.expected[0],
        options,
      );
      await advance(s.id);
      expect(await undoAnswer('practice')).toBe(true);
      expect((await current(s)).questions).toEqual(s.questions);
      expect(await db.attempts.count()).toBe(0);
    },
  );
  it.each(['skipped', 'revealed'] as const)('reverses an ordinary %s answer', async (result) => {
    const s = await startSession({ ...config, exercises: ['ja-en-type'] });
    await submitAnswer(s.id, s.questions[0].targets[0].id, '', { ...options, result });
    expect(await undoAnswer('practice')).toBe(true);
    expect((await current(s)).feedback).toBeUndefined();
  });
  it('rejects stale revisions, conflicting edits and protected assessment undo', async () => {
    const s = await startSession({ ...config, exercises: ['ja-en-type'] });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, q.expected[0], options);
    await db.words.update(q.targets[0].id, { updatedAt: '2026-11-29T00:00:00.000Z' });
    expect(await undoAnswer('practice')).toBe(false);
    expect(await db.attempts.count()).toBe(1);
    await db.sessions.update(s.id, { status: 'completed' });
    const exam = await startSession({
      ...config,
      mode: 'assessment',
      feedbackMode: 'deferred',
      exercises: ['ja-en-type'],
    });
    await submitAnswer(exam.id, exam.questions[0].targets[0].id, 'wrong', options);
    expect(await db.undoCheckpoints.count()).toBe(0);
    expect(await undoAnswer('practice')).toBe(false);
  });
  it('restores guided discovery familiarity across the transition into practice', async () => {
    const f = guidedFixture(1, false);
    await db.words.clear();
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await startLearning('guided-pack');
    const learning = (await db.packLearning.get('guided-pack'))!;
    const group = learning.groups[0];
    const word = f.words[0];
    await revealIntroduction('guided-pack', group.id, word.id);
    await rateIntroduction('guided-pack', group.id, word.id, 'unfamiliar');
    expect((await db.packLearning.get('guided-pack'))!.groups[0].phase).toBe('practice');
    expect(await undoAnswer('guided:guided-pack')).toBe(true);
    expect((await db.words.get(word.id))!.familiarity).toBeUndefined();
    expect((await db.packLearning.get('guided-pack'))!.groups[0]).toMatchObject({
      phase: 'discover',
      introduced: {},
      revealedWordId: word.id,
    });
    expect(await db.sessions.count()).toBe(0);
    await syncLearning('guided-pack');
    expect((await db.packLearning.get('guided-pack'))!.groups[0].phase).toBe('discover');
  });
  it('undoes the final guided practice answer across guided practice completion', async () => {
    const f = guidedFixture(1, false);
    await db.words.clear();
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await saveGuidedPreferences('guided-pack', { retrieval: 'mental' });
    await startLearning('guided-pack');
    const g = (await db.packLearning.get('guided-pack'))!.groups[0];
    await revealIntroduction('guided-pack', g.id, f.words[0].id);
    await rateIntroduction('guided-pack', g.id, f.words[0].id, 'unfamiliar');
    const practice = (await db.sessions.toArray())[0];
    let last: Session = practice;
    for (let i = 0; i < 10; i++) {
      const s = await current(practice);
      if (s.status !== 'active') break;
      const q = s.questions[s.index];
      last = s;
      if (q.exercise === 'mental')
        await db.sessions.update(s.id, {
          mentalRevealedIds: [...(s.mentalRevealedIds ?? []), q.id],
        });
      await submitAnswer(
        s.id,
        q.targets[0].id,
        q.choices.length ? q.targets[0].id : q.expected[0],
        { ...options, assessment: q.exercise === 'mental' ? 'knew' : undefined },
      );
      await advance(s.id);
    }
    await syncLearning('guided-pack');
    expect((await db.packLearning.get('guided-pack'))!.groups[0].phase).toBe('complete');
    const count = await db.attempts.count();
    expect(await undoAnswer('guided:guided-pack')).toBe(true);
    expect((await current(practice)).status).toBe('active');
    expect((await current(practice)).index).toBe(last.index);
    expect((await db.packLearning.get('guided-pack'))!.groups[0].phase).toBe('practice');
    expect(await db.attempts.count()).toBe(count - 1);
    expect(await db.sessions.toArray()).toEqual([await current(practice)]);
  });
});
describe('content and preferences', () => {
  it('keeps backups restorable after a new session or an unrelated conflicting edit', async () => {
    const s = await startSession({ ...config, count: 1, exercises: ['ja-en-type'] });
    await submitAnswer(s.id, s.questions[0].targets[0].id, s.questions[0].expected[0], options);
    await advance(s.id);
    expect((await createBackup()).undoCheckpoints).toHaveLength(1);
    const next = await startSession({ ...config, exercises: ['ja-en-type'] });
    expect(await db.undoCheckpoints.count()).toBe(0);
    expect(validateBackup(await createBackup()).sessions).toHaveLength(2);
    await submitAnswer(next.id, next.questions[0].targets[0].id, 'wrong', options);
    const unrelated = (await db.words.toArray()).find(
      (w) => w.id !== next.questions[0].targets[0].id,
    )!;
    await db.words.update(unrelated.id, { notes: 'Changed after checkpoint' });
    const backup = validateBackup(await createBackup());
    expect(backup.undoCheckpoints).toHaveLength(0);
    expect(backup.attempts).toHaveLength(2);
  });
  it('refreshes future questions while preserving submitted snapshots and stable history', async () => {
    const s = await startSession({
      ...config,
      count: 2,
      wordIds: [starter[0].id],
      exercises: ['ja-en-type'],
    });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, q.expected[0], options);
    await savePracticeWord({ ...q.targets[0], meanings: ['updated meaning'] });
    const saved = await current(s);
    expect(saved.questions[0]).toEqual(q);
    expect(saved.questions[1].expected).toEqual(['updated meaning']);
    expect(saved.feedback!.expected).toEqual(q.expected);
    expect(await db.undoCheckpoints.count()).toBe(0);
  });
  it('captures separate senses, links/restores existing IDs and preserves familiarity', async () => {
    const word = (await db.words.toArray())[0];
    expect((await captureCandidates(word)).map((w) => w.id)).toContain(word.id);
    await db.words.update(word.id, { archived: true, familiarity: 'partial' });
    const linked = await saveCapture(word, '', 'Immersion', word.id);
    expect(linked.word.id).toBe(word.id);
    expect(linked.word.archived).toBe(false);
    expect(linked.word.familiarity).toBe('partial');
    expect((await db.settings.get('user'))!.lastCapturePackId).toBe(linked.packId);
    const separate = await saveCapture(
      { ...word, id: crypto.randomUUID(), meanings: ['distinct sense'] },
      linked.packId,
      '',
    );
    expect(separate.word.id).not.toBe(word.id);
    expect((await db.packs.get(linked.packId))!.wordOrder).toEqual([word.id, separate.word.id]);
  });
  it('removes a future matching round made ambiguous by an edit, preserving submitted pairs', async () => {
    await db.words.bulkPut(starter.slice(8, 12).map((word) => ({ ...word, packIds: [] })));
    const s = await startSession({ ...config, count: 12, exercises: ['matching'] });
    const first = s.questions[0];
    const future = s.questions[1];
    expect(future.targets.length).toBeGreaterThanOrEqual(3);
    await submitAnswer(s.id, first.targets[0].id, first.targets[0].id, options);
    await savePracticeWord({ ...future.targets[0], meanings: future.targets[1].meanings });
    const saved = await current(s);
    expect(saved.questions[0]).toEqual(first);
    expect(saved.questions.some((question) => question.id === future.id)).toBe(false);
    // A18: matching support pairs are not planned questions.
    expect(saved.planned).toBe(plannedCount(saved.questions));
    expect(saved.resolved).toEqual([first.targets[0].id]);
    expect(await db.attempts.count()).toBe(1);
  });
  it('retains shortcuts in backups and detects simultaneous conflicts without rejecting primary context reuse', async () => {
    expect(shortcutConflicts(defaultShortcuts)).toEqual([]);
    expect(shortcutConflicts({ ...defaultShortcuts, known: ['Digit2'] })).toContain(
      'Partially familiar / Already familiar / Knew it',
    );
    expect(shortcutConflicts({ ...defaultShortcuts, repeat: ['Ctrl+KeyZ'] })).toContain(
      'New session / Undo last answer',
    );
    expect(
      shortcutConflicts({ ...defaultShortcuts, reveal: ['KeyR'], submit: ['KeyR'] }),
    ).toContain('Check answer / Reveal answer');
    const shortcuts = { reveal: ['KeyQ', 'Shift+KeyQ'], submit: ['Ctrl+Enter'], repeat: ['KeyK'] };
    await db.settings.update('user', { shortcuts });
    await restoreBackup(await createBackup());
    expect((await db.settings.get('user'))!.shortcuts).toEqual(shortcuts);
    expect(shortcutLabel(shortcuts, 'reveal')).toBe('Q / Shift+Q');
  });
  it('keeps explicit legacy bindings and yields only the default keys they claim', () => {
    const saved = { reading: ['Alt+KeyR'], undo: ['Ctrl+KeyZ'], skip: [], hint: ['KeyH'] };
    expect(bindings(saved, 'reading')).toEqual(['Alt+KeyR']);
    expect(bindings(saved, 'reveal')).toEqual(['KeyR', 'Enter', 'Space']);
    expect(bindings(saved, 'undo')).toEqual(['Ctrl+KeyZ']);
    expect(bindings(saved, 'skip')).toEqual([]);
    expect(shortcutConflicts(saved)).toEqual([]);
    expect(conflictingActions(saved, 'reveal', 'Alt+KeyR')).toEqual(['Show reading']);
    expect(conflictingActions({}, 'reveal', 'Alt+KeyZ')).toEqual(['Undo last answer']);
    expect(conflictingActions({}, 'submit', 'Enter')).toEqual([]);
    expect(bindings({ reveal: [] }, 'reveal')).toEqual([]);
    expect(bindings({}, 'reading')).toEqual(['Alt+Shift+KeyF']);
  });
  it('keeps sentence audio a separate, conflict-checked binding usable while typing', () => {
    expect(bindings({}, 'sentenceAudio')).toEqual(['Alt+Shift+KeyP']);
    expect(bindings({}, 'audio')).toEqual(['Alt+KeyP']);
    expect(conflictingActions({}, 'sentenceAudio', 'Alt+KeyP')).toEqual(['Play pronunciation']);
    expect(conflictingActions({}, 'sentenceAudio', 'Alt+KeyZ')).toEqual(['Undo last answer']);
    expect(bindings({ sentenceAudio: ['Alt+KeyP'] }, 'audio')).toEqual([]);
    expect(shortcutConflicts({ audio: ['Alt+KeyP'], sentenceAudio: ['Alt+KeyP'] })).toContain(
      'Play pronunciation / Play sentence audio',
    );
    // A learner who claimed the default key for another action keeps it there.
    expect(bindings({ reading: ['Alt+Shift+KeyP'] }, 'sentenceAudio')).toEqual([]);
    expect(bindings({ sentenceAudio: [] }, 'sentenceAudio')).toEqual([]);
    expect(answerInputBinding('sentenceAudio', 'Alt+Shift+KeyP')).toBe(true);
    expect(answerInputBinding('sentenceAudio', 'KeyS')).toBe(false);
  });
  it('binds Check answer to Enter and Space, keeping Space as text while typing (v0.14.5)', () => {
    expect(bindings({}, 'submit')).toEqual(['Enter', 'Space']);
    expect(actionLabel('submit')).toBe('Check answer');
    // An untouched default follows the new defaults; a saved list stays exactly as chosen.
    expect(bindings({ reveal: ['KeyR'] }, 'submit')).toEqual(['Enter', 'Space']);
    expect(bindings({ submit: ['Enter'] }, 'submit')).toEqual(['Enter']);
    expect(bindings({ submit: ['Ctrl+Enter', 'KeyC'] }, 'submit')).toEqual(['Ctrl+Enter', 'KeyC']);
    // Another action that claimed Space where Check answer applies keeps it.
    expect(bindings({ skip: ['Space'] }, 'submit')).toEqual(['Enter']);
    expect(shortcutConflicts(defaultShortcuts)).toEqual([]);
    expect(shortcutConflicts({})).toEqual([]);
    // Word building shows both keys; a typed answer field shows only Enter.
    expect(exerciseShortcutLabel({}, 'submit')).toBe('Enter / Space');
    expect(exerciseShortcutLabel({}, 'submit', { answerInput: true })).toBe('Enter');
    expect(answerInputBinding('submit', 'Space')).toBe(false);
    expect(answerInputBinding('submit', 'Enter')).toBe(true);
    // Reveal answer never advertises the primary keys Check answer takes.
    expect(exerciseShortcutLabel({}, 'reveal', { submitActive: true })).toBe('Alt+R / R');
    expect(exerciseShortcutLabel({ submit: ['Enter'] }, 'reveal', { submitActive: true })).toBe(
      'Alt+R / R / Space',
    );
  });
  it('suppresses exact redundant definitions while retaining useful authored explanations', () => {
    expect(
      usefulExplanation(
        'Game-context vocabulary; original practice sentence.',
        starter[0],
        starter[0].meanings,
      ),
    ).toBeUndefined();
    expect(
      usefulExplanation(
        'Game-context vocabulary; original practice sentence. Transitive verb.',
        starter[0],
        starter[0].meanings,
      ),
    ).toBe('Transitive verb.');
    const word = { ...starter[0], japanese: '画面', reading: 'がめん', meanings: ['screen'] };
    expect(usefulExplanation('画面（がめん）— screen.', word, word.meanings)).toBeUndefined();
    expect(
      usefulExplanation('画面（がめん）— screen.', { ...word, meanings: ['screen', 'display'] }, [
        'screen',
        'display',
      ]),
    ).toBeUndefined();
    expect(
      usefulExplanation('開く is the dictionary form of 開いて.', word, word.meanings),
    ).toContain('dictionary');
  });
});
