// Regression tests for the 2026-12-10 audit findings AUD-01, AUD-06 and AUD-12. The audit's
// diagnostics in docs/audit/diagnostics record the defective behaviour as historical evidence;
// these tests assert the corrected behaviour.
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  type Attempt,
  type Config,
  type ExerciseId,
  type Session,
  type Word,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { guidedFixture } from '../guided/fixture';
import { guidedPreferencesSchema } from '../guided/models';
import { guidedConfig, planGuidedQuestions } from '../guided/policy';
import { rateIntroduction, revealIntroduction, startLearning } from '../guided/service';
import { skillProgress } from '../progression/skills';
import { attempt } from '../test-fixtures';
import {
  acceptManually,
  advance,
  alternativeOutdatesExam,
  generateQuestions,
  startSession,
  submitAnswer,
} from './engine';
import { meaningAnswers, meaningsOf, senseDetails, WORD_ANSWERS_ID } from '../domain/meanings';
import { packContents } from '../progression/policy';
import { registry, seeded } from './exercises';
import { permittedExercises } from './policy';
import { difficultPracticeConfig } from './quickPractice';

const words = starterWords();
const kanji = words.filter((w) => /\p{Script=Han}/u.test(w.japanese)).slice(0, 40);
const practiced = (list: Word[], exercise: ExerciseId = 'ja-en-choice') =>
  list.map((w, i) => attempt(i, { vocabularyId: w.id, exercise, skill: registry[exercise].skill }));

beforeEach(async () => {
  await db.delete();
  await db.open();
});

function generated(list: Word[], config: Config, attempts: Attempt[], seeds = 20) {
  const questions = [];
  for (let seed = 1; seed <= seeds; seed++)
    questions.push(...generateQuestions(list, config, seed, undefined, { attempts }));
  return questions;
}

describe('AUD-01: adaptive practice chooses among the selected exercises', () => {
  it('permits only the selection, plus the introduction adaptive practice gives new words', () => {
    const config: Config = { ...defaultConfig, exercises: ['matching', 'reading'] };
    expect(config.adaptive).toBe(true);
    expect(permittedExercises(config).sort()).toEqual(['introduction', 'matching', 'reading']);
    expect(permittedExercises({ ...config, adaptive: false })).toEqual(['matching', 'reading']);
    // Pack and guided activities introduce words through their journey, not adaptively.
    expect(permittedExercises({ ...config, mode: 'assessment' })).toEqual(['matching', 'reading']);
  });

  it('a Matching-only selection generates only Matching pairs', () => {
    const list = words.slice(0, 40);
    const config: Config = { ...defaultConfig, exercises: ['matching'], count: 40 };
    const seen = new Set(generated(list, config, practiced(list)).map((q) => q.exercise));
    expect([...seen]).toEqual(['matching']);
  });

  it('a Kanji-reading-only selection generates only typed Kanji reading checks', () => {
    const config: Config = { ...defaultConfig, exercises: ['reading'], count: 40 };
    expect(config.retrieval).toBe('mixed');
    const questions = generated(kanji, config, practiced(kanji, 'reading'), 10);
    expect(questions.length).toBeGreaterThan(0);
    expect(new Set(questions.map((q) => q.exercise))).toEqual(new Set(['reading']));
  });

  it('new words still receive their adaptive introduction', () => {
    const config: Config = { ...defaultConfig, exercises: ['reading'], count: 10 };
    const seen = new Set(generated(kanji, config, [], 5).map((q) => q.exercise));
    expect(seen.has('introduction')).toBe(true);
    expect([...seen].every((id) => id === 'introduction' || id === 'reading')).toBe(true);
  });

  it('Mental recall appears only when selected, and only as meaning-and-reading recall', () => {
    const list = words.slice(0, 40);
    const typed: Config = {
      ...defaultConfig,
      exercises: ['ja-en-type', 'word-building', 'reading'],
      count: 40,
    };
    expect(generated(list, typed, practiced(list)).some((q) => q.exercise === 'mental')).toBe(
      false,
    );
    const withMental: Config = { ...typed, exercises: [...typed.exercises, 'mental'] };
    const mental = generated(list, withMental, practiced(list)).filter(
      (q) => q.exercise === 'mental',
    );
    expect(mental.length).toBeGreaterThan(0);
    expect(mental.every((q) => q.recallDirection === undefined)).toBe(true);
  });

  it('adaptive replacement during a session keeps to the selection', async () => {
    await db.words.bulkAdd(kanji);
    await db.attempts.bulkAdd(practiced(kanji, 'reading'));
    const config: Config = { ...defaultConfig, exercises: ['reading'], count: 12, maxRetries: 0 };
    await db.settings.put({ ...defaultSettings, config });
    const session = await startSession(config);
    const seen = new Set<ExerciseId>();
    for (let i = 0; i < 100; i++) {
      const s = (await db.sessions.get(session.id))!;
      if (s.status !== 'active') break;
      if (s.feedback) {
        await advance(s.id, s.feedback.id);
        continue;
      }
      const q = s.questions[s.index];
      seen.add(q.exercise);
      expect(q.recallDirection).toBeUndefined();
      await submitAnswer(s.id, q.targets[0].id, q.expected[0], { hint: false, durationMs: 100 });
    }
    expect([...seen]).toEqual(['reading']);
  });

  it('a question replaced while practising still shows its word’s example (v0.17.6)', async () => {
    await db.words.bulkAdd(kanji);
    await db.attempts.bulkAdd(practiced(kanji, 'reading'));
    await db.examples.bulkAdd(
      kanji.map((word) => ({
        id: `example-${word.id}`,
        japanese: word.japanese,
        translation: 'Synthetic example.',
        vocabularyIds: [word.id],
        segments: [],
      })),
    );
    const session = await startSession({
      ...defaultConfig,
      exercises: ['reading', 'ja-en-type', 'ja-en-choice', 'word-building'],
      count: 12,
      maxRetries: 0,
    });
    const planned = new Map(session.questions.map((q) => [q.id, q.exercise]));
    let replaced = 0;
    for (let i = 0; i < 100; i++) {
      const s = (await db.sessions.get(session.id))!;
      if (s.status !== 'active') break;
      if (s.feedback) {
        await advance(s.id, s.feedback.id);
        continue;
      }
      const q = s.questions[s.index];
      if (!planned.has(q.id)) replaced++;
      expect(q.example?.vocabularyIds).toEqual([q.targets[0].id]);
      await submitAnswer(s.id, q.targets[0].id, 'wrong', { hint: false, durationMs: 100 });
    }
    expect(replaced).toBeGreaterThan(0);
  });
});

describe('AUD-06: guided practice schedules only questions that can earn preparation', () => {
  const credit = (exercise: ExerciseId) =>
    skillProgress([
      attempt(1, {
        exercise,
        skill: registry[exercise].skill,
        progressionPolicy: 'skills-v1',
        ...(exercise === 'mental'
          ? { assessment: 'knew', result: 'self-assessed', readingAssisted: false }
          : {}),
      }),
    ]);

  it('never plans directional Mental recall, and every scored question can earn credit', () => {
    const list = guidedFixture(10, false).words.map((w) => ({
      ...w,
      familiarity: 'unfamiliar' as const,
    }));
    const preferences = guidedPreferencesSchema.parse({});
    expect(preferences.retrieval).toBe('mixed');
    const config = guidedConfig(
      preferences,
      'guided-pack',
      list.map((w) => w.id),
    );
    let scored = 0;
    for (let seed = 0; seed < 50; seed++)
      for (const q of planGuidedQuestions(list, [], [], [], preferences, config, seed)) {
        expect(q.recallDirection).toBeUndefined();
        if (q.phase === 'corrective' || q.phase === 'followup' || q.exercise === 'introduction')
          continue;
        scored++;
        expect(credit(q.exercise).size, q.exercise).toBeGreaterThan(0);
      }
    expect(scored).toBeGreaterThan(0);
  });

  it('mixed interaction does not schedule Mental recall a word has already earned', () => {
    const list = guidedFixture(10, false).words.map((w) => ({
      ...w,
      familiarity: 'unfamiliar' as const,
    }));
    const history = list.map((w, i) =>
      attempt(i, {
        vocabularyId: w.id,
        sessionId: 'earlier',
        exercise: 'mental',
        skill: 'meaning',
        assessment: 'knew',
        result: 'self-assessed',
        readingAssisted: false,
        progressionPolicy: 'skills-v1',
      }),
    );
    expect(history.every((a) => skillProgress([a]).has('mental'))).toBe(true);
    const preferences = guidedPreferencesSchema.parse({});
    const config = guidedConfig(
      preferences,
      'guided-pack',
      list.map((w) => w.id),
    );
    for (let seed = 0; seed < 30; seed++)
      for (const q of planGuidedQuestions(list, [], history, [], preferences, config, seed))
        if (q.phase !== 'corrective' && q.phase !== 'followup')
          expect(q.exercise).not.toBe('mental');
  });
});

describe('AUD-12: adaptive replacements use the session answer pool', () => {
  it('a replacement Meaning recall ignores an unintroduced homograph', async () => {
    const f = guidedFixture(15, false);
    await db.words.bulkPut(f.words);
    await db.packs.bulkPut(f.packs);
    await db.examples.bulkPut(f.examples);
    await db.settings.put(f.settings);
    const packId = 'guided-pack';
    await startLearning(packId);
    const group = (await db.packLearning.get(packId))!.groups.at(-1)!;
    for (const id of group.wordIds) {
      await revealIntroduction(packId, group.id, id);
      await rateIntroduction(packId, group.id, id, 'unfamiliar');
    }
    const introduced = new Set(group.wordIds);
    const target = f.words.find((w) => introduced.has(w.id))!;
    const future = f.words.find((w) => !introduced.has(w.id))!;
    // The unintroduced word is written like the target but means something else.
    await db.words.put({
      ...future,
      japanese: target.japanese,
      meanings: ['synthetic homograph meaning'],
      meaningDetails: undefined,
    });
    await db.attempts.bulkAdd(
      [target, ...f.words.filter((w) => introduced.has(w.id))].map((w, i) =>
        attempt(i, {
          vocabularyId: w.id,
          sessionId: `earlier-${i}`,
          exercise: 'ja-en-choice',
          skill: 'recognition',
          result: 'incorrect',
        }),
      ),
    );
    const config: Config = {
      ...difficultPracticeConfig(
        { ...f.settings.config, adaptive: true, exercises: ['ja-en-type'] },
        [packId],
      ),
      count: 2,
      maxRetries: 0,
    };
    const session = await startSession(config);
    expect(session.config.introducedOnly).toBe(true);
    // The next saved question is a choice that adaptive replacement must turn into Meaning recall.
    const choice = registry['ja-en-choice'].generate(
      target,
      f.words.filter((w) => introduced.has(w.id)),
      seeded(1),
      session.config,
      1,
    );
    choice.phase = 'initial';

    // A different first target leaves the missed word available for a unique replacement.
    const first = registry['ja-en-type'].generate(
      f.words.find((w) => introduced.has(w.id) && w.id !== target.id)!,
      f.words,
      seeded(3),
      config,
      1,
    );
    await db.sessions.update(session.id, { questions: [first, choice] });
    await submitAnswer(session.id, first.targets[0].id, first.expected[0], {
      hint: false,
      durationMs: 100,
    });
    const answered = (await db.sessions.get(session.id))!;
    await advance(session.id, answered.feedback!.id);
    const replaced = (await db.sessions.get(session.id))!.questions[1];
    expect(replaced.exercise).toBe('ja-en-type');
    expect(replaced.targets[0].id).toBe(target.id);
    expect(replaced.expected).not.toContain('synthetic homograph meaning');
    expect(replaced.otherMeanings ?? []).not.toContain('synthetic homograph meaning');
  });
});

describe('AUD-05: a saved alternative becomes an accepted answer, not a meaning', () => {
  const base = { ...words[0], packIds: ['exam-pack'] };
  const manual: Config = {
    ...defaultConfig,
    adaptive: false,
    exercises: ['ja-en-type'],
    maxRetries: 0,
    count: 1,
  };
  const answer = 'a loosely related synonym';
  async function rejected(word: Word) {
    await db.words.bulkPut([word, ...words.slice(1, 12).map((w) => ({ ...w, packIds: [] }))]);
    await db.settings.put(defaultSettings);
    const s = await startSession({ ...manual, wordIds: [word.id] });
    await submitAnswer(s.id, word.id, answer, { hint: false, durationMs: 20 });
    return s.id;
  }
  const senses = (meanings: string[]) => ({
    ...base,
    meanings,
    meaningDetails: meanings.map((meaning, i) => ({
      id: `sense-${i}`,
      meaning,
      acceptedAnswers: [],
    })),
  });

  it('stores it once for the word, never prompts with it and accepts it later (v0.16.7)', async () => {
    const word = senses(['water']);
    await acceptManually(await rejected(word), answer);
    const after = (await db.words.get(word.id))!;
    expect(after.meanings).toEqual(['water']);
    expect(after.meaningDetails).toEqual([
      { id: 'sense-0', meaning: 'water', acceptedAnswers: [] },
      { id: WORD_ANSWERS_ID, meaning: 'Other accepted answers', acceptedAnswers: [answer] },
    ]);
    expect(meaningsOf(after)).toEqual([{ meaning: 'water', id: 'sense-0', acceptedAnswers: [] }]);
    const pool = [after, ...words.slice(1, 12)];
    for (let seed = 1; seed <= 40; seed++) {
      for (const id of ['en-ja-type', 'en-ja-choice', 'word-building'] as const)
        expect(registry[id].generate(after, pool, seeded(seed), manual, 1).prompt).not.toBe(answer);
      expect(
        registry['ja-en-type'].generate(after, pool, seeded(seed), manual, 1).expected,
      ).toContain(answer);
    }
  });

  it('several meanings: no meaning is chosen and sense identities are unchanged', async () => {
    const word = senses(['defense', 'protection']);
    await acceptManually(await rejected(word), answer);
    const after = (await db.words.get(word.id))!;
    expect(after.meanings).toEqual(['defense', 'protection']);
    expect(after.meaningDetails).toEqual([
      ...word.meaningDetails,
      { id: WORD_ANSWERS_ID, meaning: 'Other accepted answers', acceptedAnswers: [answer] },
    ]);
  });

  it('a word without meaning details keeps its first-meaning prompt', async () => {
    const word = { ...base, meanings: ['water', 'cold water'], meaningDetails: undefined };
    await acceptManually(await rejected(word), answer);
    const after = (await db.words.get(word.id))!;
    expect(after.meanings).toEqual(['water', 'cold water']);
    expect(senseDetails(after)).toEqual([]);
    expect(meaningAnswers(after)).toContain(answer);
    const pool = [after, ...words.slice(1, 12)];
    for (let seed = 1; seed <= 20; seed++)
      expect(registry['en-ja-type'].generate(after, pool, seeded(seed), manual, 1).prompt).toBe(
        'water',
      );
  });

  it('warns only when a current final exam result would become outdated', async () => {
    const word = senses(['water']);
    const id = await rejected(word);
    expect(await alternativeOutdatesExam(id, answer)).toBe(false);
    const exam = (contents: string) =>
      ({
        id: `exam-${contents.length}`,
        status: 'completed',
        officialExam: { packId: 'exam-pack', contents },
      }) as Session;
    // An exam over different content is already outdated: no warning.
    await db.sessions.put(exam('[]'));
    expect(await alternativeOutdatesExam(id, answer)).toBe(false);
    await db.sessions.put(exam(packContents([word], [])));
    expect(await alternativeOutdatesExam(id, answer)).toBe(true);
    // Checking changes nothing.
    expect((await db.words.get(word.id))!.meaningDetails).toEqual(word.meaningDetails);
  });
});
