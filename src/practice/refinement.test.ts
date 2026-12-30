import { beforeEach, describe, expect, it } from 'vitest';
import { db, setFamiliarity, deleteWord } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  independent,
  type Config,
  type Attempt,
  type Session,
  type Example,
  exampleSchema,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { attempt } from '../test-fixtures';
import { dimension, wordMetrics } from '../analytics/metrics';
import { chooseAdaptive, vocabularyWeight } from './policy';
import { registry, seeded } from './exercises';
import {
  acceptManually,
  advance,
  generateQuestions,
  selectPool,
  startSession,
  submitAnswer,
  revealReading,
  missedPractice,
} from './engine';
import { canShowReading } from './readings';
import { meaningAnswers } from '../domain/meanings';
import { assessmentPreset } from './assessmentPolicy';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { commitImport, previewRows } from '../transfer/files';

const words = starterWords()
  .slice(0, 12)
  .map((w) => ({ ...w, packIds: [] }));
const manual: Config = {
  ...defaultConfig,
  adaptive: false,
  exercises: ['ja-en-type'],
  maxRetries: 0,
  count: 1,
};
const options = { hint: false, durationMs: 20 };
async function savedContextPractice(example: Example) {
  const word = words[0];
  const session = await startSession({ ...manual, wordIds: [word.id] });
  const config: Config = { ...session.config, exercises: ['context-meaning'] };
  const question = registry['context-meaning'].generate(word, words, seeded(1), config, 1, [
    example,
  ]);
  await db.sessions.update(session.id, { config, questions: [{ ...question, phase: 'initial' }] });
  return session.id;
}
const self = (i: number, overrides: Partial<Attempt> = {}) =>
  attempt(i, {
    vocabularyId: words[0].id,
    exercise: 'mental',
    skill: 'meaning',
    assessment: 'knew',
    result: 'self-assessed',
    readingAssisted: false,
    ...overrides,
  });
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.words.bulkPut(words);
  await db.settings.put(defaultSettings);
});

describe('objective and interaction policies', () => {
  it('uses the same adaptive weights when non-evidence follows initial checks (A40)', () => {
    const ids = ['ja-en-choice', 'ja-en-type', 'reading'] as const;
    const history = [
      attempt(1, { exercise: 'reading', skill: 'reading', result: 'incorrect' }),
      attempt(2, { exercise: 'reading', skill: 'reading', result: 'incorrect' }),
    ];
    const later = Array.from({ length: 22 }, (_, i) =>
      attempt(i + 3, {
        exercise: 'reading',
        skill: 'reading',
        ...(i < 10 ? { phase: 'corrective' } : { equivalent: true }),
      }),
    );
    const choices = (attempts: Attempt[]) =>
      Array.from({ length: 100 }, (_, i) =>
        chooseAdaptive(words[0], [...ids], manual, attempts, () => i / 100),
      );
    expect(choices([...history, ...later])).toEqual(choices(history));
  });

  it('gives materially different distributions for identical histories and random draws', () => {
    const ids = ['ja-en-choice', 'ja-en-type', 'en-ja-type', 'reading'] as const;
    const history = [self(1), self(2)];
    const counts = { comprehension: 0, production: 0 };
    for (let seed = 0; seed < 1000; seed++)
      for (const objective of ['comprehension', 'production'] as const)
        counts[objective] += Number(
          chooseAdaptive(words[0], [...ids], { ...manual, objective }, history, seeded(seed)) ===
            'en-ja-type',
        );
    expect(counts.comprehension).toBe(0);
    expect(counts.production).toBeGreaterThan(600);
  });
  it('uses repeated self-assessment to reduce successful skill selection and target partial recall', () => {
    const ids = ['ja-en-type', 'reading'] as const;
    const counts = (history: Attempt[]) =>
      Array.from({ length: 500 }, (_, seed) =>
        chooseAdaptive(
          words[0],
          [...ids],
          { ...manual, objective: 'comprehension' },
          history,
          seeded(seed),
        ),
      ).filter((id) => id === 'ja-en-type').length;
    expect(counts([self(1), self(2)])).toBeLessThan(
      counts([self(1, { assessment: 'partial' }), self(2, { assessment: 'partial' })]) - 100,
    );
  });
  it('honors explicit exercise and weak-skill restrictions regardless of objective', () => {
    const q = generateQuestions(
      words,
      { ...manual, count: 12, retrieval: 'mental', objective: 'production' },
      4,
    );
    expect(q.every((q) => q.exercise === 'ja-en-type')).toBe(true);
    const reading = generateQuestions(
      words,
      {
        ...defaultConfig,
        count: 12,
        weakSkill: 'reading',
        objective: 'production',
        retrieval: 'mental',
      },
      4,
    );
    // A weak skill narrows the selected exercises; it never substitutes Mental recall (AUD-01).
    expect(reading.every((q) => q.exercise === 'reading')).toBe(true);
  });
  it('never turns selected typed checks into Mental recall, whatever the saved retrieval (AUD-01)', () => {
    for (const retrieval of ['typed', 'mental', 'mixed'] as const) {
      const q = generateQuestions(
        words.map((w) => ({ ...w, familiarity: 'familiar' })),
        { ...defaultConfig, retrieval, count: 24 },
        3,
      );
      expect(new Set(q.slice(0, 12).map((q) => q.targets[0].id)).size).toBe(12);
      expect(q.some((q) => q.exercise === 'mental')).toBe(false);
      expect(q.every((q) => defaultConfig.exercises.includes(q.exercise))).toBe(true);
      // Selected Mental recall appears, only in its current meaning-and-reading form.
      const withMental = generateQuestions(
        words.map((w) => ({ ...w, familiarity: 'familiar' })),
        { ...defaultConfig, retrieval, exercises: ['mental', 'reading'], count: 24 },
        3,
      );
      expect(withMental.every((q) => ['mental', 'reading'].includes(q.exercise))).toBe(true);
      expect(withMental.some((q) => q.exercise === 'mental')).toBe(true);
      expect(withMental.every((q) => !q.recallDirection)).toBe(true);
    }
  });
  it('separates unfamiliar, introduced, weak and familiar ordering without duplicating words', () => {
    const introduced = wordMetrics([
      attempt(1, { exercise: 'introduction', result: 'studied', phase: 'introduction' }),
    ]);
    const weak = wordMetrics([
      attempt(1, { result: 'incorrect' }),
      attempt(2, { result: 'incorrect' }),
    ]);
    expect(vocabularyWeight(words[0], weak, defaultConfig)).toBeGreaterThan(
      vocabularyWeight(words[0], introduced, defaultConfig),
    );
    expect(
      vocabularyWeight(words[0], undefined, { ...defaultConfig, mixedNew: 'more' }),
    ).toBeGreaterThan(
      vocabularyWeight(words[0], undefined, { ...defaultConfig, mixedNew: 'less' }),
    );
  });
});

describe('directional recall and evidence integrity', () => {
  for (const direction of ['meaning', 'production', 'reading'] as const)
    it(`persists ${direction} self-assessment and never objective correctness`, async () => {
      const started = await startSession({
        ...manual,
        exercises: ['mental'],
        mentalDirection: direction,
      });
      // New sessions only ask the current form (AUD-06); a directional question saved by an
      // earlier version keeps its direction and evidence.
      expect(started.questions[0].recallDirection).toBeUndefined();
      const s = await savedDirectional(started, direction);
      const q = s.questions[0];
      expect(q.skill).toBe(direction);
      expect(q.prompt).toBe(
        direction === 'production' ? q.targets[0].meanings[0] : q.targets[0].japanese,
      );
      expect(canShowReading(q, { ...s.config, readingDisplay: 'always' })).toBe(false);
      await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
      db.close();
      await db.open();
      const a = (await submitAnswer(s.id, q.targets[0].id, '', {
        ...options,
        assessment: 'knew',
      }))!;
      expect(a.recallDirection).toBe(direction);
      expect(dimension(a)).toBe(direction);
      expect(a.automaticResult).toBeUndefined();
      expect(independent(a)).toBe(false);
      expect((await db.sessions.get(s.id))?.status).toBe('completed');
    });
  it('keeps legacy mental reveals in meaning and records unknown historical assistance honestly', () => {
    const old = self(1, {
      recallDirection: undefined,
      skill: 'recall',
      result: 'revealed',
      reveal: true,
      readingAssisted: undefined,
    });
    expect(dimension(old)).toBe('meaning');
    const m = wordMetrics([old]);
    expect(m.accuracy).toBeNull();
    expect(m.errors).toBe(0);
    const channels = wordMetrics([
      old,
      self(2),
      self(3, { readingAssisted: true }),
      self(4, { hint: true }),
    ]).profiles.meaning.self;
    expect(channels.unknownAssistance.total).toBe(1);
    expect(channels.unassisted.total).toBe(1);
    expect(channels.readingAssisted.total).toBe(1);
    expect(channels.otherAssisted.total).toBe(1);
  });
  it('a reading reveal during meaning-direction Mental recall keeps independent meaning credit (A26)', async () => {
    const s = await startSession({ ...manual, exercises: ['mental'], wordIds: [words[0].id] });
    const q = { ...s.questions[0], recallDirection: 'meaning' as const };
    await db.sessions.update(s.id, { questions: [q] });
    await revealReading(s.id, q.id, words[0].id);
    await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    const a = (await submitAnswer(s.id, words[0].id, '', { ...options, assessment: 'knew' }))!;
    expect(a.result).toBe('self-assessed');
    expect(a.readingAssisted).toBe(false);
    const twice = [a, { ...a, id: 'second', sessionId: 'second' }];
    const m = wordMetrics(twice);
    expect(m.self.known).toBe(2);
    expect(m.weakSkills.recognition).toBe(false);
    // Historical attempts keep the assistance they recorded.
    const historical = wordMetrics(twice.map((x) => ({ ...x, readingAssisted: true })));
    expect(historical.weakSkills.recognition).toBe(true);
    expect(historical.profiles.meaning.label).toBe('Not assessed');
  });
  it('can show strong comprehension with untested Japanese production', () => {
    const history = Array.from({ length: 6 }, (_, i) =>
      attempt(i, { sessionId: String(i), skill: 'meaning' }),
    );
    const m = wordMetrics(history);
    expect(m.objectives.comprehension.label).toBe('Strong evidence');
    expect(m.objectives.production.label).toBe('Not assessed');
    expect(m.objectives.balanced.label).toBe('Familiar');
    const production = Array.from({ length: 3 }, (_, i) =>
      attempt(i + 10, {
        sessionId: `production-${i}`,
        skill: 'production',
        exercise: 'en-ja-type',
      }),
    );
    expect(wordMetrics([...history, production[0]]).objectives.balanced.label).not.toBe(
      'Strong evidence',
    );
    expect(wordMetrics([...history, ...production]).objectives.balanced.label).toBe(
      'Strong evidence',
    );
    expect(m.profiles.production.label).toBe('Not assessed');
    expect(
      wordMetrics(history.map((a) => ({ ...a, phase: 'corrective' }))).objectives.comprehension
        .label,
    ).not.toBe('Strong evidence');
    expect(
      wordMetrics(Array.from({ length: 30 }, (_, i) => self(i))).objectives.comprehension.label,
    ).toBe('Not assessed');
  });
  it('never lets positive self-ratings wash difficulty out of objective Strong thresholds', () => {
    const history = Array.from({ length: 6 }, (_, i) =>
      attempt(i, { skill: 'meaning', sessionId: String(i) }),
    );
    history.push(
      attempt(7, { result: 'skipped', skill: 'meaning' }),
      attempt(8, { result: 'skipped', skill: 'meaning' }),
    );
    expect(
      wordMetrics([...history, ...Array.from({ length: 20 }, (_, i) => self(i + 10))]).objectives
        .comprehension.label,
    ).not.toBe('Strong evidence');
  });
  it('keeps self-assessed weaknesses by direction when another direction gets many new ratings', () => {
    const history = [
      self(1, { recallDirection: 'production', assessment: 'partial' }),
      self(2, { recallDirection: 'production', assessment: 'did-not-know' }),
      ...Array.from({ length: 25 }, (_, i) => self(i + 10)),
    ];
    expect(wordMetrics(history).weakSkills.production).toBe(false);
    expect(wordMetrics(history).profiles.production.label).toBe('Needs practice');
    const config = missedPractice(history, manual);
    // A missed directional rating is practiced as the current Mental recall (AUD-06).
    const q = generateQuestions(selectPool(words, history, config), config, 4)[0];
    expect(q).toMatchObject({ exercise: 'mental', skill: 'meaning' });
    expect(q.recallDirection).toBeUndefined();
  });
});

describe('familiarity, corrections, alternatives and backups', () => {
  it('marks and clears familiarity without creating attempts or losing checked history', async () => {
    const history = attempt(1, { vocabularyId: words[0].id });
    await db.attempts.put(history);
    await setFamiliarity([words[0].id], 'familiar');
    expect(
      selectPool(await db.words.toArray(), [], { ...manual, selection: 'familiar' }).map(
        (w) => w.id,
      ),
    ).toEqual([words[0].id]);
    expect(
      generateQuestions([(await db.words.get(words[0].id))!], { ...defaultConfig, count: 1 }, 1)[0]
        .exercise,
    ).not.toBe('introduction');
    await setFamiliarity([words[0].id], undefined);
    expect((await db.words.get(words[0].id))?.familiarity).toBeUndefined();
    expect(await db.attempts.toArray()).toEqual([history]);
  });
  it('keeps retries bounded after repeated failure and adds none near a finite end', async () => {
    const s = await startSession({
      ...manual,
      count: 12,
      wordIds: [words[0].id],
      maxRetries: 1,
      retryGap: 2,
    });
    while ((await db.sessions.get(s.id))?.status === 'active') {
      const current = (await db.sessions.get(s.id))!;
      const q = current.questions[current.index];
      await submitAnswer(s.id, q.targets[0].id, 'wrong', options);
      await advance(s.id);
    }
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.questions).toHaveLength(13);
    expect(saved.questions.filter((q) => q.phase === 'corrective')).toHaveLength(1);
  });
  it('shares a 25% session addition budget across distinct struggling words', async () => {
    const s = await startSession({ ...manual, count: 12, maxRetries: 3, retryGap: 2 });
    while ((await db.sessions.get(s.id))?.status === 'active') {
      const current = (await db.sessions.get(s.id))!;
      const q = current.questions[current.index];
      await submitAnswer(s.id, q.targets[0].id, 'wrong', options);
      await advance(s.id);
    }
    expect((await db.sessions.get(s.id))?.questions).toHaveLength(15);
  });
  it('preserves manual provenance, original snapshots and cancels the rejected-answer retry', async () => {
    // Starter words each have one meaning; several meanings require a choice (AUD-05).
    expect(words.every((word) => word.meanings.length === 1)).toBe(true);
    const s = await startSession({ ...manual, count: 8, maxRetries: 1 });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, 'authored alternative', options);
    await acceptManually(s.id, 'authored alternative');
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.feedback).toMatchObject({
      result: 'correct',
      automaticResult: 'incorrect',
      expected: q.expected,
    });
    expect(saved.questions).toHaveLength(8);
    expect(saved.questions[0]).toEqual(q);
    // Saved as an accepted answer of the word's only meaning, never as a new meaning (AUD-05).
    const word = (await db.words.get(q.targets[0].id))!;
    expect(word.meanings).not.toContain('authored alternative');
    expect(meaningAnswers(word)).toContain('authored alternative');
    expect(independent(saved.feedback!)).toBe(true);
  });
  it('persists contextual alternatives only to the authored example and keeps immutable expected answers', async () => {
    const w = words[0];
    const example: Example = {
      id: 'authored',
      japanese: `${w.japanese}です。`,
      translation: 'It is water.',
      vocabularyIds: [w.id],
      targetVocabularyId: w.id,
      targetSurface: w.japanese,
      contextMeanings: ['water'],
      segments: [
        { text: w.japanese, blank: true, acceptedAnswers: [w.japanese] },
        { text: 'です。', blank: false, acceptedAnswers: [] },
      ],
    };
    await db.examples.put(example);
    const id = await savedContextPractice(example);
    await submitAnswer(id, w.id, 'drinking water', options);
    await acceptManually(id, 'drinking water');
    expect((await db.examples.get(example.id))?.contextMeanings).toContain('drinking water');
    expect((await db.words.get(w.id))?.meanings).not.toContain('drinking water');
    expect((await db.sessions.get(id))?.feedback?.expected).toEqual(['water']);
  });
  it('keeps approved blank alternatives out of distractors and rolls back edits to changed examples', async () => {
    const w = words[0];
    const example: Example = {
      id: 'blank',
      japanese: `${w.japanese}です。`,
      translation: 'It is water.',
      vocabularyIds: [w.id],
      targetVocabularyId: w.id,
      targetSurface: w.japanese,
      contextMeanings: ['water'],
      distractors: ['お水', '火'],
      segments: [
        { text: w.japanese, blank: true, acceptedAnswers: [w.japanese] },
        { text: 'です。', blank: false, acceptedAnswers: [] },
      ],
    };
    await db.examples.put(example);
    const s = await startSession({
      ...manual,
      exercises: ['sentence-completion'],
      wordIds: [w.id],
    });
    await submitAnswer(s.id, w.id, 'お水', options);
    await acceptManually(s.id, 'お水');
    const saved = exampleSchema.parse(await db.examples.get(example.id));
    expect(saved.segments[0].acceptedAnswers).toContain('お水');
    expect(saved.distractors).toEqual(['火']);
    await advance(s.id);
    const next = await savedContextPractice(saved);
    await submitAnswer(next, w.id, 'a new sense', options);
    await db.examples.update(example.id, { translation: 'Edited after generation.' });
    await expect(acceptManually(next, 'a new sense')).rejects.toThrow(/changed/);
    expect((await db.sessions.get(next))?.feedback?.result).toBe('incorrect');
    expect((await db.examples.get(example.id))?.contextMeanings).not.toContain('a new sense');
  });
  for (const exercise of ['reading', 'en-ja-type'] as const)
    it(`saves an explicitly approved ${exercise} variant without changing automatic correctness`, async () => {
      const config = {
        ...manual,
        exercises: [exercise],
        wordIds: [words[0].id],
        acceptKana: false,
      };
      const s = await startSession(config);
      const alternative = exercise === 'reading' ? 'おみず' : 'お水';
      if (exercise === 'en-ja-type') {
        const saved = registry[exercise].generate(words[0], words, seeded(1), config, 1);
        const feedback = attempt(1, {
          sessionId: s.id,
          vocabularyId: words[0].id,
          questionId: saved.id,
          prompt: saved.prompt,
          expected: saved.expected,
          exercise,
          variant: exercise,
          skill: 'production',
          answer: alternative,
          result: 'incorrect',
          automaticResult: 'incorrect',
        });
        await db.attempts.add(feedback);
        await db.sessions.update(s.id, {
          config,
          questions: [saved],
          feedback,
          resolved: [words[0].id],
        });
      } else {
        await submitAnswer(s.id, words[0].id, alternative, options);
      }
      await acceptManually(s.id, alternative);
      const word = (await db.words.get(words[0].id))!;
      expect(exercise === 'reading' ? word.readings : word.acceptedJapanese).toContain(alternative);
      expect((await db.sessions.get(s.id))?.feedback).toMatchObject({
        result: 'correct',
        automaticResult: 'incorrect',
      });
    });
  it('preserves familiarity on overwrite and uses a new identity when deleted text is imported without an ID', async () => {
    const w = words[0];
    await setFamiliarity([w.id], 'partial');
    const preview = await previewRows([
      { id: w.id, japanese: w.japanese, reading: w.reading, meanings: JSON.stringify(w.meanings) },
    ]);
    preview.rows[0].action = 'update';
    await commitImport(preview);
    expect((await db.words.get(w.id))?.familiarity).toBe('partial');
    await deleteWord(w.id);
    await commitImport(
      await previewRows([
        { japanese: w.japanese, reading: w.reading, meanings: JSON.stringify(w.meanings) },
      ]),
    );
    expect(await db.words.get(w.id)).toBeUndefined();
    const imported = (await db.words.toArray()).find((word) => word.japanese === w.japanese)!;
    expect(imported.id).not.toBe(w.id);
    expect(imported.familiarity).toBeUndefined();
  });
  it('retains an authored upcoming snapshot when live examples disappear instead of violating the requested weak skill', async () => {
    const w = words[0];
    await db.examples.put({
      id: 'temporary-context',
      japanese: `${w.japanese}です。`,
      translation: 'It is water.',
      vocabularyIds: [w.id],
      targetVocabularyId: w.id,
      targetSurface: w.japanese,
      contextMeanings: ['water'],
      segments: [
        { text: w.japanese, blank: true, acceptedAnswers: [w.japanese] },
        { text: 'です。', blank: false, acceptedAnswers: [] },
      ],
    });
    const s = await startSession({
      ...defaultConfig,
      count: 2,
      weakSkill: 'contextual',
      exercises: [...defaultConfig.exercises, 'sentence-completion'],
      wordIds: [w.id],
      maxRetries: 0,
    });
    await submitAnswer(s.id, w.id, s.questions[0].expected[0], options);
    await db.examples.delete('temporary-context');
    await advance(s.id);
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.questions[1]).toEqual(s.questions[1]);
    expect(saved.questions[1].skill).toBe('contextual');
  });
  it('keeps versions 1/2/3 readable and round trips new metadata with deleted history', async () => {
    await setFamiliarity([words[1].id], 'partial');
    const s = await savedDirectional(
      await startSession({ ...manual, exercises: ['mental'], wordIds: [words[0].id] }),
      'production',
    );
    const q = s.questions[0];
    await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    await submitAnswer(s.id, words[0].id, '', { ...options, assessment: 'partial' });
    await deleteWord(words[0].id);
    const backup = await createBackup();
    for (const version of [1, 2, 3]) {
      const legacy = { ...backup, version, words: [], sessions: [], attempts: [], examples: [] };
      expect(validateBackup(legacy).version).toBe(version);
    }
    await restoreBackup(backup);
    expect(await db.words.get(words[0].id)).toBeUndefined();
    expect((await db.words.get(words[1].id))?.familiarity).toBe('partial');
    expect((await db.attempts.toArray())[0].recallDirection).toBe('production');
    expect((await db.sessions.get(s.id))?.questions[0]).toEqual(q);
  });
});

describe('assessment evidence', () => {
  it('defaults presets to deferred, caps distinct vocabulary, and excludes self-assessment from objective tests', async () => {
    const config = assessmentPreset({ ...manual, count: 50 }, 'meaning');
    const s = await startSession(config);
    expect(s.config.feedbackMode).toBe('deferred');
    expect(s.questions).toHaveLength(12);
    expect(new Set(s.questions.flatMap((q) => q.targets.map((w) => w.id))).size).toBe(12);
    expect(s.questions.every((q) => q.exercise !== 'mental')).toBe(true);
    await db.sessions.update(s.id, { status: 'completed' });
    const mental = await startSession(assessmentPreset(manual, 'production', true));
    expect(mental.questions[0]).toMatchObject({ exercise: 'mental', skill: 'meaning' });
    expect(mental.questions[0].recallDirection).toBeUndefined();
    expect((await db.settings.get('user'))?.config).toEqual(defaultSettings.config);
  });
  it('never converts deferred exams into answer-revealing mental interactions', () => {
    const q = generateQuestions(
      words,
      {
        ...manual,
        adaptive: true,
        mode: 'exam',
        feedbackMode: 'deferred',
        retrieval: 'mental',
        count: 12,
      },
      3,
    );
    expect(q.every((q) => q.exercise === 'ja-en-type')).toBe(true);
  });
});

/** Replace the first question with a directional Mental recall as an earlier version saved it. */
async function savedDirectional(s: Session, direction: 'meaning' | 'production' | 'reading') {
  const word = s.questions[0].targets[0];
  const question = registry.mental.generate(
    word,
    words,
    seeded(1),
    { ...s.config, mentalDirection: direction },
    1,
  );
  const questions = [{ ...question, phase: s.questions[0].phase }, ...s.questions.slice(1)];
  await db.sessions.update(s.id, { questions });
  return { ...s, questions };
}
