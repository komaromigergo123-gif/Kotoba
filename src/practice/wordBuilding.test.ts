import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { refreshFutureQuestions } from './editing';
import { registry, seeded } from './exercises';
import { packPreparation } from '../progression/policy';
import { skillProgress } from '../progression/skills';
import { attemptOutcome } from './sessionHistory';
import {
  acceptManually,
  canAcceptManually,
  advance,
  finishSession,
  generateQuestions,
  startSession,
  submitAnswer,
} from './engine';
import { resumeLegacyPractice } from './resumeLegacyPractice';
import { answerCheckpoint, sealSession, undoAnswer } from './undo';
import { bindings, canCaptureBinding, conflictingActions } from './shortcutPolicy';
import { canShowReading } from './readings';
import { audioEligibility } from '../pronunciation/policy';
import { constructibleEquivalents } from './wordBuilding';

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

  it('keeps visually confusable line distractors out of new boards without changing accepted answers', () => {
    const learned = ['一', 'ー', '―', '–', '―-'].map((form) => word(form));
    const longVowel = generate(word('セーブー', { acceptedJapanese: ['せーぶー'] }), learned);
    expect(longVowel.tiles?.filter((tile) => tile === 'ー')).toHaveLength(2);
    expect(longVowel.tiles).not.toEqual(expect.arrayContaining(['一']));
    expect(longVowel.tiles?.some((tile) => /[-―–]/u.test(tile))).toBe(false);
    expect(registry['word-building'].evaluate(longVowel, 'セ一ブ一')).toBe(false);
    expect(registry['word-building'].evaluate(longVowel, 'せーぶー')).toBe(true);
    const kanji = generate(word('一日'), learned);
    expect(kanji.tiles).toContain('一');
    expect(kanji.tiles).not.toContain('ー');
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
    const sharedMeaning = { ...target, meaningDetails: undefined };
    expect(generate(sharedMeaning, [overlap]).prompt).toBe('choice');
    sharedMeaning.meanings = ['selection'];
    const blocked = generate(sharedMeaning, [overlap]);
    expect(blocked.equivalents).toEqual(['選定']);
    expect(blocked.tiles).not.toContain('定');
    expect(constructibleEquivalents(blocked)).toEqual([]);
    expect(questionSchema.parse(blocked)).toEqual(blocked);
    expect(registry[blocked.exercise].evaluate(blocked, '選定')).toBe(false);

    // Both readings of the prompt are possible when required tiles already contain the answer.
    const ambiguous = generate(sharedMeaning, [{ ...overlap, japanese: '択選' }]);
    expect(constructibleEquivalents(ambiguous)).toEqual(['択選']);
    expect(registry[ambiguous.exercise].evaluate(ambiguous, '択選')).toBe(true);

    const saved = {
      ...ambiguous,
      equivalents: ['択選', '選選'],
      expected: ['選択', '択選', '選選'],
    };
    expect(constructibleEquivalents(saved)).toEqual(['択選']);
  });

  it('retains the protected-mode ambiguity safeguard', () => {
    const target = word('選択', { meanings: ['selection'] });
    const overlap = word('選定', { meanings: ['selection'] });
    const exam = { ...config, mode: 'exam' as const };
    const ambiguous = registry['word-building'].generate(target, [overlap], seeded(2), exam, 1);
    expect(ambiguous.equivalents).toEqual(['選定']);
    expect(constructibleEquivalents(ambiguous)).toEqual(['選定']);
    const questions = generateQuestions(
      [target, overlap],
      { ...exam, exercises: ['word-building', 'ja-en-type'] },
      2,
      undefined,
      { targetIds: [target.id] },
    );
    expect(questions[0]?.exercise).toBe('ja-en-type');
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

  it('seals one checkpoint per submission and aborts the whole answer on a failed seal', async () => {
    const s = await startSession({ ...config, count: 2 });
    const write = vi.spyOn(db.undoCheckpoints, 'put');
    try {
      write.mockRejectedValueOnce(new Error('storage full'));
      await expect(submitAnswer(s.id, w.id, w.japanese, options)).rejects.toThrow('storage full');
      expect(await db.attempts.count()).toBe(0);
      expect(await db.sessions.get(s.id)).toEqual(s);
      write.mockClear();
      const answer = await submitAnswer(s.id, w.id, w.japanese, options);
      expect(write).toHaveBeenCalledTimes(1);
      expect(write.mock.calls[0][0].expectedSession).toEqual(await db.sessions.get(s.id));
      await advance(s.id, answer!.id);
      expect(write).toHaveBeenCalledTimes(2);
      expect(write.mock.calls[1][0].expectedSession).toEqual(await db.sessions.get(s.id));
      expect(await undoAnswer('practice')).toBe(true);
      expect(await db.attempts.count()).toBe(0);
    } finally {
      write.mockRestore();
    }
  });

  it('round-trips an interrupted tile board through backup and sync validation', async () => {
    const s = await startSession(config);
    const backup = await createBackup();
    expect(backup.version).toBe(16);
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
    await db.words.add(word('選定', { meanings: w.meanings }));
    const s = await startSession({ ...config, count: 2, wordIds: [w.id] });
    const [original, futureQuestion] = s.questions;
    expect(constructibleEquivalents(futureQuestion)).toEqual([]);
    // A previous release deliberately included all equivalent forms in the board.
    const saved = {
      ...futureQuestion,
      expected: [...futureQuestion.expected, '選定'],
      tiles: [...futureQuestion.tiles!, '定'],
    };
    await db.sessions.update(s.id, { questions: [original, saved] });
    await db.words.update(w.id, { notes: 'An updated note' });
    await refreshFutureQuestions();
    const [active, future] = (await db.sessions.get(s.id))!.questions;
    // The unanswered current question carries the edited word too (v0.17.0), tiles unchanged.
    const edited = { ...original.targets[0], notes: 'An updated note' };
    expect(active).toEqual({ ...original, targets: [edited] });
    expect(future.tiles).toEqual(saved.tiles);
    expect(future.expected).toEqual(saved.expected);
    expect(future.targets[0].notes).toBe('An updated note');
  });

  it.each([false, true])(
    'credits a neutral equivalent exactly once, permanent=%s',
    async (permanent) => {
      const alt = word('択選', { meanings: w.meanings });
      await db.words.add(alt);
      const s = await startSession({ ...config, wordIds: [w.id] });
      const a = await submitAnswer(s.id, w.id, alt.japanese, options);
      const current = (await db.sessions.get(s.id))!;
      expect(canAcceptManually(current)).toBe(true);
      const before = packPreparation([w, alt], [a!]);
      expect(before.percent).toBe(packPreparation([w, alt], []).percent);
      expect(canAcceptManually({ ...current, config: { ...config, mode: 'assessment' } })).toBe(
        false,
      );
      await acceptManually(s.id, permanent ? alt.japanese : undefined, a!.id);
      await acceptManually(s.id, alt.japanese, a!.id);
      const attempts = await db.attempts.toArray();
      expect(attempts).toHaveLength(1);
      expect(independent(attempts[0])).toBe(false);
      expect(packPreparation([w, alt], attempts).percent).toBeGreaterThan(before.percent);
      expect(skillProgress(attempts).has('word-building')).toBe(true);
      expect(attemptOutcome(attempts[0]).label).toBe('Accepted manually');
      expect(checkedSnapshot(await createBackup()).attempts[0].creditedEquivalent).toBe(true);
      expect(await undoAnswer('practice')).toBe(true);
      expect(await db.attempts.count()).toBe(0);
      expect((await db.words.get(w.id))?.acceptedJapanese).toEqual(permanent ? [alt.japanese] : []);
      expect(await db.words.count()).toBe(2);
    },
  );
  it('keeps Always accept on the tested sense through backup and subsequent generation', async () => {
    const meanings = ['choice', 'selection'];
    const target = {
      ...w,
      meanings,
      meaningDetails: meanings.map((meaning) => ({
        id: 'sense-' + meaning,
        meaning,
        acceptedAnswers: [],
      })),
    };
    const alt = word('択選', { meanings });
    await db.words.bulkPut([target, alt]);
    const s = await startSession({ ...config, wordIds: [w.id] });
    const q = s.questions[0];
    const a = await submitAnswer(s.id, w.id, alt.japanese, options);
    expect(a?.equivalent).toBe(true);
    await acceptManually(s.id, alt.japanese, a!.id);
    const saved = checkedSnapshot(await createBackup()).words.find((word) => word.id === w.id)!;
    expect(saved.acceptedJapanese).toEqual([]);
    for (const sense of saved.meaningDetails!) {
      const later = registry['word-building'].generate(
        saved,
        [saved, alt],
        seeded(1),
        config,
        1,
        [],
        [saved, alt],
        [],
        sense.meaning,
      );
      expect(later.meaningId).toBe(sense.id);
      if (sense.id === q.meaningId) {
        expect(sense.acceptedJapanese).toEqual([alt.japanese]);
        expect(later.equivalents).not.toContain(alt.japanese);
        expect(later.disambiguation).toBeUndefined();
      } else {
        expect(sense.acceptedJapanese).toBeUndefined();
        expect(later.equivalents).toContain(alt.japanese);
      }
    }
  });

  it('accepts a constructible equivalent without independent target evidence', async () => {
    await db.words.update(w.id, { acceptedJapanese: ['選擇'] });
    await db.words.add(word('択選', { meanings: w.meanings }));
    const s = await startSession({ ...config, wordIds: [w.id] });
    const q = s.questions[0];
    expect(constructibleEquivalents(q)).toEqual(['択選']);
    const equivalent = await submitAnswer(s.id, w.id, '択選', options);
    expect(equivalent).toMatchObject({ result: 'correct', equivalent: true });
    expect(independent(equivalent!)).toBe(false);
    await advance(s.id);

    const next = await startSession({ ...config, wordIds: [w.id] });
    const authored = await submitAnswer(next.id, w.id, '選擇', options);
    expect(authored).toMatchObject({ result: 'correct' });
    expect(authored?.equivalent).toBeFalsy();
    expect(independent(authored!)).toBe(true);
  });

  it('repairs unanswered restored typing while preserving submitted feedback, evidence and undo', async () => {
    const savedConfig: Config = {
      ...config,
      count: 2,
      exercises: ['en-ja-type'],
      acceptKana: false,
    };
    const s = await startSession({ ...config, count: 2 });
    const questions = [1, 2].map((seed) =>
      registry['en-ja-type'].generate(w, [], seeded(seed), savedConfig, 1),
    );
    const legacy = { ...s, config: savedConfig, questions };
    const feedback = attempt(1, {
      vocabularyId: w.id,
      questionId: questions[0].id,
      sessionId: s.id,
      exercise: 'en-ja-type',
      skill: 'production',
      result: 'correct',
    });
    const answered = { ...legacy, feedback, resolved: [w.id] };
    await db.attempts.add(feedback);
    await db.sessions.put(answered);
    const backup = await createBackup();
    const old = { ...backup, version: 9 as const };
    expect(content(backup)).toBe(content(old));
    await restoreBackup(old);
    expect((await db.sessions.get(s.id))?.questions).toEqual(questions);
    await db.undoCheckpoints.put((await answerCheckpoint(legacy, feedback.id))!);
    await sealSession(answered);

    await resumeLegacyPractice(s.id);
    const repaired = (await db.sessions.get(s.id))!;
    expect(repaired.feedback).toEqual(feedback);
    expect(repaired.questions[0]).toEqual(questions[0]);
    expect(repaired.questions[1]).toMatchObject({ exercise: 'word-building', id: questions[1].id });
    expect(repaired.planned).toBe(legacy.planned);
    expect(questionSchema.parse(repaired.questions[1])).toEqual(repaired.questions[1]);
    expect(await db.attempts.get(feedback.id)).toEqual(feedback);
    await advance(s.id);
    expect(await undoAnswer('practice')).toBe(true);
    await resumeLegacyPractice(s.id);
    const undone = (await db.sessions.get(s.id))!;
    expect(undone.questions.map((q) => q.exercise)).toEqual(['word-building', 'word-building']);
    expect(undone.index).toBe(0);
    expect(await db.attempts.get(feedback.id)).toBeUndefined();
    await finishSession(s.id);
    expect((await startSession(savedConfig)).questions.map((q) => q.exercise)).toEqual([
      'word-building',
      'word-building',
    ]);
  });

  it('prevents a paused adaptive configuration from generating obsolete questions', async () => {
    const configWithWeakness: Config = {
      ...config,
      count: 2,
      adaptive: true,
      retrieval: 'typed',
      weakSkill: 'production',
      exercises: ['en-ja-type'],
    };
    const s = await startSession({ ...config, count: 2, exercises: ['ja-en-type'] });
    await db.sessions.update(s.id, { config: configWithWeakness });
    await submitAnswer(s.id, w.id, w.meanings[0], options);
    await advance(s.id);
    const next = (await db.sessions.get(s.id))!.questions[1];
    // Neither the retired English → Japanese typing nor a substituted directional Mental recall
    // (AUD-01, AUD-06): no selected exercise tests production, so the saved question stays.
    expect(next.exercise).not.toBe('en-ja-type');
    expect(next.exercise).not.toBe('mental');
    expect(next).toEqual(s.questions[1]);
  });

  it.each(['exam', 'assessment'] as const)(
    'keeps already-started %s questions and evidence intact',
    async (mode) => {
      const s = await startSession(config);
      const savedConfig: Config = {
        ...config,
        mode,
        exercises: ['en-ja-type'],
        feedbackMode: 'deferred',
      };
      const question = registry['en-ja-type'].generate(w, [], seeded(1), savedConfig, 1);
      await db.sessions.update(s.id, { config: savedConfig, questions: [question] });
      await resumeLegacyPractice(s.id);
      expect((await db.sessions.get(s.id))?.questions).toEqual([question]);
      expect(await submitAnswer(s.id, w.id, w.japanese, options)).toMatchObject({
        exercise: 'en-ja-type',
        skill: 'production',
        result: 'correct',
      });
    },
  );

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
