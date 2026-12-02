import { beforeEach, describe, expect, it } from 'vitest';
import { canBuild } from '../domain/characters';
import {
  defaultConfig,
  independent,
  japanese,
  questionSchema,
  type Config,
  type Word,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { db } from '../db/database';
import { attempt } from '../test-fixtures';
import { content, checkedSnapshot } from '../sync/snapshot';
import { createBackup, restoreBackup, validateBackup } from '../transfer/files';
import { refreshFutureQuestions } from './editing';
import { registry, seeded } from './exercises';
import { advance, generateQuestions, startSession, submitAnswer } from './engine';
import { bindings, canCaptureBinding, conflictingActions } from './shortcutPolicy';
import { canShowReading } from './readings';
import { audioEligibility } from '../pronunciation/policy';

const base = starterWords()[0];
const word = (japanese: string, extra: Partial<Word> = {}): Word => ({
  ...base,
  id: japanese,
  japanese,
  reading: 'ひらがな',
  packIds: [],
  meanings: [japanese + ' meaning'],
  ...extra,
});
const config: Config = {
  ...defaultConfig,
  adaptive: false,
  count: 1,
  exercises: ['word-building'],
};
const generate = (w: Word, pool: Word[] = [], seed = 2) =>
  registry['word-building'].generate(w, pool, seeded(seed), config, 1);
const options = { hint: false, durationMs: 1 };

describe('character construction', () => {
  it.each([
    '水',
    'まま',
    'カタカナ',
    '取り戻す',
    '超長距離旅客輸送運行管理業務主任者',
    '𠮷野',
    '葛󠄀西',
  ])('keeps a valid solution and randomized positions for %s', (japanese) => {
    const w = word(japanese);
    const q = generate(w);
    expect(questionSchema.parse(q)).toEqual(q);
    expect(canBuild(q.tiles!, japanese)).toBe(true);
    expect(q.tiles!.length).toBeGreaterThanOrEqual(10);
    expect(q.tiles).toEqual(generate(w).tiles);
    expect(
      new Set([2, 3, 4, 5].map((seed) => generate(w, [], seed).tiles!.join(''))).size,
    ).toBeGreaterThan(1);
    expect(registry[q.exercise].evaluate(q, q.expected[0])).toBe(true);
    if (japanese.length > 1) expect(q.tiles!.join('').startsWith(japanese)).toBe(false);
    expect(() => questionSchema.parse({ ...q, tiles: ['偽'] })).toThrow(/buildable/);
  });

  it('prefers visually related and learned characters and excludes unlearned pool characters', () => {
    const target = word('未');
    const learned = word('鱗');
    const future = word('龘');
    const q = generateQuestions([target, learned, future], config, 2, undefined, {
      targetIds: [target.id],
      attempts: [attempt(1, { vocabularyId: learned.id })],
    })[0];
    expect(q.tiles).toEqual(expect.arrayContaining(['未', '末', '鱗']));
    expect(q.tiles).not.toContain('龘');
  });

  it('supports authored alternatives and distinguishes equivalent entries from the target', () => {
    const target = word('選択', {
      meanings: ['selection', 'choice'],
      meaningDetails: [
        { id: 'selection', meaning: 'selection', acceptedAnswers: [] },
        { id: 'choice', meaning: 'choice', acceptedAnswers: ['option'] },
      ],
      acceptedJapanese: ['選擇', 'せんたく'],
    });
    const overlap = word('選定', { meanings: ['selection'] });
    const distinct = generate(target, [overlap]);
    expect(distinct.prompt).toBe('choice');
    expect(distinct.expected).toEqual(['選択', '選擇', 'せんたく']);
    expect(distinct.expected.every((answer) => canBuild(distinct.tiles!, japanese(answer)))).toBe(
      true,
    );
    expect(registry[distinct.exercise].evaluate(distinct, 'ひらがな')).toBe(false);
    expect(registry[distinct.exercise].evaluate(distinct, '択選')).toBe(false);
    const ambiguous = generate({ ...target, meaningDetails: undefined }, [overlap]);
    expect(ambiguous.equivalents).toEqual(['選定']);
    expect(registry[ambiguous.exercise].evaluate(ambiguous, '選定')).toBe(true);
  });

  it('keeps new default bindings separate from older custom bindings', () => {
    expect(bindings({ reveal: ['Digit1'] }, 'tile1')).toEqual([]);
    expect(bindings({ reveal: ['Digit1'] }, 'reveal')).toEqual(['Digit1']);
    expect(conflictingActions({}, 'reveal', 'Digit0')).toContain('Character tile 10');
    expect(bindings({}, 'removeTile')).toEqual(['Backspace']);
    expect(canCaptureBinding('Backspace', 'removeTile')).toBe(true);
    expect(canCaptureBinding('Backspace', 'submit')).toBe(false);
  });
});

describe('saved construction and typing', () => {
  const w = word('選択');
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.words.add(w);
  });

  it('round-trips an interrupted tile board through backup and sync validation', async () => {
    const s = await startSession(config);
    const backup = await createBackup();
    expect(backup.version).toBe(10);
    const portable = checkedSnapshot(backup);
    expect(portable.sessions[0].questions[0].tiles).toEqual(s.questions[0].tiles);
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))));
    expect((await db.sessions.get(s.id))?.questions).toEqual(s.questions);
    const q = s.questions[0];
    expect(await submitAnswer(s.id, w.id, w.japanese, options)).toMatchObject({
      exercise: 'word-building',
      skill: 'construction',
      result: 'correct',
    });
    expect(canShowReading(q, { ...config, readingDisplay: 'always' })).toBe(false);
    expect(audioEligibility(s, q, w.id, 'word')).toBe(false);
  });

  it('keeps saved tile order when a vocabulary edit leaves the accepted answers unchanged', async () => {
    const s = await startSession({ ...config, count: 2 });
    await db.words.update(w.id, { notes: 'An updated note' });
    await refreshFutureQuestions();
    const [active, future] = (await db.sessions.get(s.id))!.questions;
    expect(active).toEqual(s.questions[0]);
    expect(future.tiles).toEqual(s.questions[1].tiles);
    expect(future.targets[0].notes).toBe('An updated note');
  });

  it('preserves old typing on restore and normalizes its saved preference only for a new session', async () => {
    const legacy = { ...config, count: 2, exercises: ['en-ja-type'] as const, acceptKana: false };
    const s = await startSession({ ...config, count: 2 });
    const savedConfig = { ...legacy, exercises: [...legacy.exercises] };
    const questions = [1, 2].map((seed) =>
      registry['en-ja-type'].generate(w, [], seeded(seed), savedConfig, 1),
    );
    await db.sessions.update(s.id, { config: savedConfig, questions });
    const backup = await createBackup();
    const old = { ...backup, version: 9 as const };
    expect(content(backup)).toBe(content(old));
    await restoreBackup(old);
    expect((await db.sessions.get(s.id))?.questions).toEqual(questions);
    expect(await submitAnswer(s.id, w.id, w.japanese, options)).toMatchObject({
      exercise: 'en-ja-type',
      skill: 'production',
      result: 'correct',
    });
    await advance(s.id);
    expect((await db.sessions.get(s.id))?.questions[1]).toEqual(questions[1]);
    await submitAnswer(s.id, w.id, w.japanese, options);
    await advance(s.id);
    expect(
      (await startSession(savedConfig)).questions.every((q) => q.exercise === 'word-building'),
    ).toBe(true);
  });

  it('reveals only in practice and records incorrect or deferred checked answers without assistance', async () => {
    const s = await startSession({ ...config, count: 2 });
    const revealed = await submitAnswer(s.id, w.id, '', { ...options, result: 'revealed' });
    expect(revealed).toMatchObject({ result: 'revealed', reveal: true });
    expect(independent(revealed!)).toBe(false);
    await advance(s.id);
    expect(await submitAnswer(s.id, w.id, '択選', options)).toMatchObject({ result: 'incorrect' });
    await advance(s.id);

    const exam = await startSession({ ...config, mode: 'exam', feedbackMode: 'deferred' });
    expect(
      await submitAnswer(exam.id, w.id, '', { ...options, result: 'revealed' }),
    ).toBeUndefined();
    expect(
      await submitAnswer(exam.id, w.id, w.japanese, { ...options, hint: true }),
    ).toBeUndefined();
    expect(
      await submitAnswer(exam.id, w.id, w.japanese, { ...options, audioAssisted: true }),
    ).toMatchObject({ result: 'correct', audioAssisted: false });
  });
});
