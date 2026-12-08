import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { db, KotobaDB } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  exerciseIds,
  independent,
  recallDirections,
  type Config,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { attempt } from '../test-fixtures';
import { summarize, rate, wordMetrics, outcomeLabel } from '../analytics/metrics';
import { convertKana, finalizeKana } from '../components/JapaneseInput';
import {
  automaticReading,
  canShowReading,
  readingIsAssistance,
  readingKey,
  testsMeaningOnly,
} from './readings';
import {
  startSession,
  submitAnswer,
  advance,
  revealReading,
  selectPool,
  missedPractice,
  finishSession,
} from './engine';
import { chooseAdaptive } from './policy';
import { undoAnswer } from './undo';
import { registry, seeded } from './exercises';
import { installContextExamples } from '../domain/contextExamples';

const words = starterWords();
const manual: Config = {
  ...defaultConfig,
  adaptive: false,
  maxRetries: 0,
  exercises: ['ja-en-type'],
};
const options = { hint: false, durationMs: 10 };
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkAdd(words);
  await db.settings.put(defaultSettings);
});

describe('separate evidence and denominators', () => {
  it('reinterprets historical mental reveals as 75/15/10 self-assessment without objective credit', () => {
    const data = Array.from({ length: 20 }, (_, i) =>
      attempt(i, {
        exercise: 'mental',
        result: 'revealed',
        reveal: true,
        assessment: i < 15 ? 'knew' : i < 18 ? 'partial' : 'did-not-know',
      }),
    );
    const m = summarize(data);
    expect(m.self).toEqual({
      total: 20,
      known: 15,
      partial: 3,
      unknown: 2,
      fullRate: 0.75,
      partialRate: 0.15,
      unknownRate: 0.1,
    });
    expect(m.accuracy).toBeNull();
    expect(m.assisted).toBe(0);
    expect(m.revealed).toBe(0);
    expect(outcomeLabel(data[0])).toBe('Knew it');
    expect(data.every((a) => !independent(a))).toBe(true);
    expect(wordMetrics(data).status).not.toBe('Strong');
  });
  it('does not dilute ten initial successes with five successful corrective answers', () => {
    const data = Array.from({ length: 15 }, (_, i) =>
      attempt(i, { phase: i < 10 ? 'initial' : 'corrective' }),
    );
    const m = summarize(data);
    expect(m.accuracy).toBe(1);
    expect(m.objectiveTotal).toBe(10);
    expect(m.correctiveRate).toBe(1);
    expect(m.correctiveTotal).toBe(5);
  });
  it('includes unassisted failures, with separate recognition, recall, assistance, equivalents and self-assessment', () => {
    const data = [
      attempt(1),
      attempt(2, { result: 'incorrect' }),
      attempt(3, { skill: 'recognition', exercise: 'ja-en-choice' }),
      attempt(4, { hint: true }),
      attempt(5, { result: 'skipped' }),
      attempt(6, { result: 'revealed', reveal: true }),
      attempt(7, { result: 'manual' }),
      attempt(8, { equivalent: true }),
      attempt(9, { phase: 'introduction', result: 'revealed', reveal: true }),
      attempt(10, { exercise: 'mental', assessment: 'partial', result: 'revealed', reveal: true }),
      attempt(11, { readingAssisted: true }),
      attempt(12, { phase: 'followup' }),
    ];
    const m = summarize(data);
    expect(m.objectiveTotal).toBe(3);
    expect(m.accuracy).toBeCloseTo(2 / 3);
    expect(m.recallAccuracy).toBe(0.5);
    expect(m.recognitionAccuracy).toBe(1);
    expect(m.self.partialRate).toBe(1);
    expect(m.assistedRate).toBe(1);
    expect(m.skipped).toBe(1);
    expect(m.revealed).toBe(1);
    expect(rate(data.slice(3))).toBeNull();
  });
  it('keeps skipped/revealed difficulties out of accuracy but prevents Strong and selects them as weak', () => {
    const data = Array.from({ length: 20 }, (_, i) =>
      attempt(i, {
        vocabularyId: words[0].id,
        sessionId: String(i),
        skill: i % 2 ? 'production' : 'meaning',
        result: i < 12 ? 'correct' : i % 2 ? 'revealed' : 'skipped',
        reveal: i >= 12 && i % 2 === 1,
      }),
    );
    expect(rate(data)).toBe(1);
    expect(wordMetrics(data).status).not.toBe('Strong');
    expect(selectPool(words, data, { ...manual, selection: 'weak' }).map((w) => w.id)).toEqual([
      words[0].id,
    ]);
  });
});

describe('readings, conversion, preferences and context', () => {
  it('ignores old furigana booleans and protects answers', () => {
    const q = registry['ja-en-type'].generate(words[0], words, seeded(1), manual, 1);
    expect(automaticReading(q, { ...manual, furigana: true, readingDisplay: undefined })).toBe(
      false,
    );
    const intro = { ...q, exercise: 'introduction' as const };
    expect(automaticReading(intro, manual)).toBe(true);
    expect(automaticReading(intro, { ...manual, readingDisplay: 'hidden' })).toBe(false);
    for (const exercise of [
      'reading',
      'en-ja-type',
      'en-ja-choice',
      'sentence-completion',
    ] as const)
      expect(canShowReading({ ...q, exercise }, { ...manual, readingDisplay: 'always' })).toBe(
        false,
      );
    expect(canShowReading(q, { ...manual, mode: 'assessment' })).toBe(false);
    expect(canShowReading(q, { ...manual, mode: 'exam', feedbackMode: 'deferred' })).toBe(false);
    expect(
      automaticReading({ ...q, exercise: 'matching' }, { ...manual, readingDisplay: 'always' }),
    ).toBe(false);
  });
  it('persists a current-question reading reveal, which a meaning prompt does not count as assistance (A26)', async () => {
    const s = await startSession({ ...manual, count: 2 });
    const q = s.questions[0];
    await revealReading(s.id, q.id, q.targets[0].id);
    db.close();
    await db.open();
    expect((await db.sessions.get(s.id))?.readingRevealedKeys).toContain(
      readingKey(q.id, q.targets[0].id),
    );
    // Classified at submission by the current rule, also for a session interrupted earlier.
    const a = await submitAnswer(s.id, q.targets[0].id, q.expected[0], options);
    expect(q.exercise).toBe('ja-en-type');
    expect(a?.readingAssisted).toBe(false);
    expect(independent(a!)).toBe(true);
    await advance(s.id);
    const next = s.questions[1];
    expect((await db.sessions.get(s.id))?.readingRevealedKeys).not.toContain(
      readingKey(next.id, next.targets[0].id),
    );
    const b = await submitAnswer(s.id, next.targets[0].id, next.expected[0], options);
    expect(b?.readingAssisted).toBe(false);
  });
  it('classifies shown readings by the tested skill, sharing the audio predicate (A26, F02)', async () => {
    // Matching targets and automatic display (`always`) follow the same rule.
    const matching = await startSession({
      ...manual,
      exercises: ['matching'],
      count: 4,
      readingDisplay: 'always',
    });
    const board = matching.questions[0];
    for (const exercise of exerciseIds)
      for (const recallDirection of [undefined, ...recallDirections]) {
        const variant = { ...board, exercise, recallDirection };
        // Readings can be shown only where they reveal pronunciation alone, so no current
        // exercise counts a shown reading as assistance; protected sessions show none.
        if (canShowReading(variant, manual)) expect(readingIsAssistance(variant)).toBe(false);
        expect(readingIsAssistance(variant)).toBe(
          exercise !== 'introduction' && !testsMeaningOnly(variant),
        );
      }
    const target = board.targets[0];
    await revealReading(matching.id, board.id, target.id);
    expect((await db.sessions.get(matching.id))?.readingRevealedKeys).toContain(
      readingKey(board.id, target.id),
    );
    const pair = board.choices.find((c) => c.id === target.id)!;
    const a = await submitAnswer(matching.id, target.id, pair.id, options);
    expect(a?.result).toBe('correct');
    expect(a?.readingAssisted).toBe(false);
  });
  it('rejects persisted reading reveals in protected reading assessments', async () => {
    const s = await startSession({
      ...manual,
      mode: 'assessment',
      count: 1,
      exercises: ['reading'],
      readingDisplay: 'always',
    });
    const q = s.questions[0];
    await revealReading(s.id, q.id, q.targets[0].id);
    expect((await db.sessions.get(s.id))?.readingRevealedKeys).toBeUndefined();
  });
  it('converts with WanaKana, retaining pending syllables, existing Japanese and final n', () => {
    for (const [romaji, kana] of [
      ['taberu', 'たべる'],
      ['kakunin', 'かくにん'],
      ['akirameru', 'あきらめる'],
      ['gakkou', 'がっこう'],
      ['shouganai', 'しょうがない'],
      ['neko', 'ねこ'],
      ['NEKO', 'ネコ'],
    ])
      expect(finalizeKana(convertKana(romaji), true)).toBe(kana);
    expect(convertKana('k')).toBe('k');
    expect(convertKana('n')).toBe('n');
    expect(convertKana('gakk')).toBe('がkk');
    expect(convertKana('猫 カタカナ taberu')).toBe('猫 カタカナ たべる');
    expect(finalizeKana('hon', false)).toBe('hon');
    expect(finalizeKana('ほn', true)).toBe('ほん');
  });
  it.each([
    ['du', 'づ'],
    ['dzu', 'づ'],
    ['di', 'ぢ'],
    ['dzi', 'ぢ'],
    ['zu', 'ず'],
    ['ji', 'じ'],
    ['tsudzuki', 'つづき'],
    ['tsuduki', 'つづき'],
    ['se-bu', 'せーぶ'],
    ['SE-BU', 'セーブ'],
    ['ko-hi-', 'こーひー'],
    ['KO-HI-', 'コーヒー'],
    ['ookii', 'おおきい'],
    ["kan'i", 'かんい'],
    ['xtsu', 'っ'],
    ['ltsu', 'っ'],
  ])('converts %s to %s as incremental input, pasted text and final input', (romaji, kana) => {
    const typed = [...romaji].reduce((value, char) => convertKana(value + char), '');
    expect(typed).toBe(kana);
    expect(convertKana(romaji)).toBe(kana);
    expect(finalizeKana(romaji, true)).toBe(kana);
  });

  it('converts an inserted hyphen beside committed kana and preserves standalone punctuation', () => {
    expect(convertKana('セ-ブ こ-ひ- - カナ')).toBe('セーブ こーひー - カナ');
    expect(convertKana('-カナ / カナ- / -')).toBe('ーカナ / カナー / -');
    expect(convertKana('1-2 - 猫')).toBe('1-2 - 猫');
    expect(finalizeKana('セ-ブ', false)).toBe('セ-ブ');
  });

  it('does not weaken kanji requirements when conversion yields kana', () => {
    const q = registry['en-ja-type'].generate(
      words[0],
      words,
      seeded(1),
      { ...manual, acceptKana: false },
      1,
    );
    expect(registry['en-ja-type'].evaluate(q, q.targets[0].reading)).toBe(false);
  });
  it('keeps temporary launches separate and saves only explicit Quick Practice changes', async () => {
    const before = await db.settings.get('user');
    const matching = await startSession({ ...manual, count: 2, exercises: ['matching'] });
    expect((await db.settings.get('user'))?.config).toEqual(before?.config);
    await db.sessions.update(matching.id, { status: 'completed' });
    const exam = await startSession({ ...manual, mode: 'assessment', count: 1 });
    expect((await db.settings.get('user'))?.config).toEqual(before?.config);
    await db.sessions.update(exam.id, { status: 'completed' });
    await startSession({ ...manual, count: 7 }, true);
    expect((await db.settings.get('user'))?.config.count).toBe(7);
  });
  it('records normal contextual translation as authored context without assistance', async () => {
    await installContextExamples();
    const s = await startSession({
      ...manual,
      count: 1,
      exercises: ['sentence-completion'],
      wordIds: ['context-eat'],
    });
    const q = s.questions[0];
    expect(q.contextualVariant).toBe('translation');
    expect(q.example?.translation).toMatch(/eat|ate/);
    const a = await submitAnswer(s.id, q.targets[0].id, q.expected[0], options);
    expect(a?.contextualVariant).toBe('translation');
    expect(independent(a!)).toBe(true);
    // A19: Japanese-only completion is retired. Approved sentences and a saved
    // japanese-only preference still produce the translation variant.
    expect(
      registry['sentence-completion'].generate(
        q.targets[0],
        words,
        seeded(1),
        { ...manual, contextualVariant: 'japanese-only' },
        1,
        [{ ...q.example!, japaneseOnly: true }],
      ).contextualVariant,
    ).toBe('translation');
    await finishSession(s.id);
    const legacy = await startSession({
      ...manual,
      count: 1,
      contextualVariant: 'japanese-only',
      exercises: ['sentence-completion'],
      wordIds: ['context-eat'],
    });
    expect(legacy.config.contextualVariant).toBe('translation');
    expect(legacy.questions[0].contextualVariant).toBe('translation');
  });
});

describe('transactional pair and self-assessment progression', () => {
  it('varies delayed contextual retrieval using another authored sentence without altering the original snapshot', async () => {
    await installContextExamples();
    const s = await startSession({
      ...manual,
      count: 7,
      wordIds: ['context-eat'],
      exercises: ['sentence-completion'],
      maxRetries: 1,
    });
    const q = structuredClone(s.questions[0]);
    await submitAnswer(s.id, q.targets[0].id, 'wrong', options);
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.questions[0]).toEqual(q);
    expect(saved.questions[4]).toMatchObject({
      exercise: 'sentence-completion',
      phase: 'corrective',
      retryOf: q.id,
    });
    expect(saved.questions[4].example?.id).not.toBe(q.example?.id);
    expect(saved.questions[4].prompt).not.toBe(q.prompt);
    expect(saved.questions[4].targets[0].id).toBe(q.targets[0].id);
    expect(
      registry['sentence-completion'].evaluate(saved.questions[4], saved.questions[4].expected[0]),
    ).toBe(true);
  });
  it('A19: a corrective retry of a saved Japanese-only question without another sentence uses translation', async () => {
    await installContextExamples();
    const s = await startSession({
      ...manual,
      count: 7,
      wordIds: ['context-eat'],
      exercises: ['sentence-completion'],
      maxRetries: 1,
    });
    // An interrupted pre-retirement session: the saved question is Japanese-only and
    // its sentence is the only remaining one for the word.
    const legacy = {
      ...structuredClone(s.questions[0]),
      contextualVariant: 'japanese-only' as const,
    };
    await db.sessions.update(s.id, { questions: [legacy, ...s.questions.slice(1)] });
    const others = (
      await db.examples.where('vocabularyIds').equals('context-eat').toArray()
    ).filter((e) => e.id !== legacy.example?.id);
    await db.examples.bulkDelete(others.map((e) => e.id));
    const authored = await db.examples.toArray();
    const attempt = await submitAnswer(s.id, legacy.targets[0].id, 'wrong', options);
    expect(attempt?.contextualVariant).toBe('japanese-only');
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.questions[0]).toEqual(legacy);
    const retry = saved.questions.find((q) => q.retryOf === legacy.id)!;
    expect(retry).toMatchObject({ phase: 'corrective', contextualVariant: 'translation' });
    expect(retry.example?.id).toBe(legacy.example?.id);
    expect(retry.example?.translation).toBe(legacy.example?.translation);
    expect(await db.examples.toArray()).toEqual(authored);
  });
  it('saves wrong and corrective matching pairs without a feedback screen or confirmations, then waits on the completed board', async () => {
    const s = await startSession({ ...manual, count: 3, exercises: ['matching'] });
    const q = s.questions[0];
    const [a, b] = q.targets;
    const submit = (targetId: string, answer: string, revision: number) =>
      submitAnswer(s.id, targetId, answer, { ...options, questionId: q.id, revision });
    await Promise.all([submit(a.id, b.id, 0), submit(a.id, b.id, 0)]);
    expect(await db.attempts.count()).toBe(1);
    expect((await db.sessions.get(s.id))?.feedback).toBeUndefined();
    expect((await db.sessions.get(s.id))?.resolved).toHaveLength(0);
    db.close();
    await db.open();
    const retry = await submit(a.id, a.id, 1);
    expect(retry?.phase).toBe('corrective');
    expect((await db.sessions.get(s.id))?.resolved).toEqual([a.id]);
    for (let i = 1; i < q.targets.length; i++)
      await submit(q.targets[i].id, q.targets[i].id, i + 1);
    // The completed board stays with its last pair as feedback, across a restart, until the
    // learner continues explicitly.
    db.close();
    await db.open();
    const completed = (await db.sessions.get(s.id))!;
    expect(completed).toMatchObject({ status: 'active', index: 0 });
    expect(completed.resolved).toHaveLength(q.targets.length);
    expect(completed.feedback).toMatchObject({
      vocabularyId: q.targets.at(-1)!.id,
      result: 'correct',
    });
    await advance(s.id, 'stale-feedback');
    expect((await db.sessions.get(s.id))?.status).toBe('active');
    await advance(s.id, completed.feedback!.id);
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
    const attempts = await db.attempts.toArray();
    expect(attempts).toHaveLength(4);
    expect(attempts.find((a) => a.result === 'incorrect')).toMatchObject({
      vocabularyId: a.id,
      distractorId: b.id,
      phase: 'initial',
      result: 'incorrect',
    });
  });
  it('undoes the final pair of a completed matching board back to the open board', async () => {
    const s = await startSession({ ...manual, count: 3, exercises: ['matching'] });
    const q = s.questions[0];
    for (const [i, target] of q.targets.entries())
      await submitAnswer(s.id, target.id, target.id, {
        ...options,
        questionId: q.id,
        revision: i,
      });
    expect((await db.sessions.get(s.id))?.feedback?.vocabularyId).toBe(q.targets.at(-1)!.id);
    expect(await undoAnswer('practice')).toBe(true);
    const restored = (await db.sessions.get(s.id))!;
    expect(restored).toMatchObject({ status: 'active', index: 0 });
    expect(restored.feedback).toBeUndefined();
    expect(restored.resolved).toEqual(q.targets.slice(0, -1).map(({ id }) => id));
    expect(await db.attempts.count()).toBe(q.targets.length - 1);
  });
  it('deferred matching saves used cards independently of correctness and auto-finishes identically', async () => {
    const s = await startSession({
      ...manual,
      count: 2,
      exercises: ['matching'],
      mode: 'exam',
      feedbackMode: 'deferred',
    });
    const [a, b] = s.questions[0].targets;
    await submitAnswer(s.id, a.id, b.id, options);
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.feedback).toBeUndefined();
    expect(saved.resolved).toEqual([a.id]);
    expect(saved.matchingChosenIds).toEqual([b.id]);
    await submitAnswer(s.id, b.id, b.id, options);
    expect(await db.attempts.count()).toBe(1);
    await submitAnswer(s.id, b.id, a.id, options);
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
    expect(await db.attempts.count()).toBe(2);
  });
  it('keeps immediate matching exam errors distinct from completed correct pairs', async () => {
    const s = await startSession({
      ...manual,
      count: 3,
      exercises: ['matching'],
      mode: 'exam',
      feedbackMode: 'immediate',
    });
    const [a, b] = s.questions[0].targets;
    await submitAnswer(s.id, a.id, b.id, options);
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.resolved).toEqual([a.id]);
    expect(saved.matchingResults?.[a.id]).toEqual({ choiceId: b.id, result: 'incorrect' });
    expect(saved.matchingChosenIds).toEqual([b.id]);
    await submitAnswer(s.id, b.id, b.id, options);
    expect(await db.attempts.count()).toBe(1);
  });
  it('known self-assessment advances without corrective repetition; unknown schedules a delayed retrieval', async () => {
    const s = await startSession({ ...manual, count: 7, exercises: ['mental'], maxRetries: 1 });
    let q = s.questions[0];
    await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    const known = await submitAnswer(s.id, q.targets[0].id, '', { ...options, assessment: 'knew' });
    expect(known?.result).toBe('self-assessed');
    let saved = (await db.sessions.get(s.id))!;
    expect(saved.index).toBe(1);
    expect(saved.feedback).toBeUndefined();
    expect(saved.questions).toHaveLength(7);
    q = saved.questions[1];
    await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    await submitAnswer(s.id, q.targets[0].id, '', { ...options, assessment: 'did-not-know' });
    saved = (await db.sessions.get(s.id))!;
    expect(saved.questions[5].retryOf).toBe(q.id);
  });
  it('unknown mental recall selects weak vocabulary while known avoids recognition scaffolding', () => {
    const history = [1, 2].map((i) =>
      attempt(i, {
        vocabularyId: words[0].id,
        exercise: 'mental',
        assessment: 'did-not-know',
        result: 'revealed',
        reveal: true,
      }),
    );
    expect(selectPool(words, history, { ...manual, selection: 'weak' }).map((w) => w.id)).toEqual([
      words[0].id,
    ]);
    expect(
      chooseAdaptive(
        words[0],
        ['ja-en-choice', 'en-ja-type'],
        { ...manual, objective: 'production' },
        [attempt(1, { exercise: 'mental', assessment: 'knew', result: 'revealed', reveal: true })],
      ),
    ).toBe('en-ja-type');
    const missed = missedPractice(
      [
        ...history,
        attempt(3, {
          vocabularyId: words[1].id,
          exercise: 'reading',
          skill: 'reading',
          result: 'incorrect',
        }),
        attempt(4, { vocabularyId: words[2].id, equivalent: true }),
      ],
      manual,
    );
    expect(missed.wordIds).toEqual([words[0].id, words[1].id]);
    expect(missed.preferredExercises?.[words[1].id]).toBe('reading');
  });
  it('migrates v2 settings without rewriting active session snapshots or historical mental attempts', async () => {
    const name = `v021-migration-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(2).stores({
      words: 'id',
      packs: 'id',
      examples: 'id',
      sessions: 'id,status,startedAt',
      attempts:
        'id,sessionId,vocabularyId,timestamp,[vocabularyId+sessionId],[sessionId+questionId+vocabularyId]',
      settings: 'id',
      metadata: 'key',
    });
    await old.open();
    const legacy = {
      ...defaultSettings,
      furigana: true,
      readingDisplay: undefined,
      config: { ...manual, furigana: true, readingDisplay: undefined },
    };
    const historical = attempt(1, {
      exercise: 'mental',
      assessment: 'knew',
      result: 'revealed',
      reveal: true,
    });
    await old.table('settings').put(legacy);
    await old.table('attempts').put(historical);
    const active = await startSession({
      ...manual,
      count: 1,
      furigana: true,
      readingDisplay: undefined,
    });
    await old.table('sessions').put(active);
    old.close();
    const migrated = new KotobaDB(name);
    try {
      await migrated.open();
      expect((await migrated.settings.get('user'))?.config.readingDisplay).toBe('introductions');
      expect((await migrated.settings.get('user'))?.config.furigana).toBe(false);
      expect(await migrated.attempts.get('1')).toEqual(historical);
      expect(await migrated.sessions.get(active.id)).toEqual(active);
    } finally {
      await migrated.delete();
    }
  });
});
