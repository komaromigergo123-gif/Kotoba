import { remainingWords } from '../guided/progression';
import { generateQuestions, selectPool, startSession } from '../practice/engine';
import { registry } from '../practice/exercises';
import { vocabularyWeight } from '../practice/policy';
import { describe, it, expect } from 'vitest';
import {
  packPreparation,
  preparationConfig,
  packPracticeConfig,
  packExamUnlocked,
  examResult,
  examGrade,
  examPassed,
  formatScore,
  currentExamContents,
  packContents,
} from './policy';
import { packExamHistory, officialExamStatus } from './examHistory';
import { percent } from '../analytics/metrics';
import {
  defaultConfig,
  type Attempt,
  type Session,
  type Example,
  type Word,
} from '../domain/models';
import { effectiveDifficulty, manualDifficulty, wordMetrics } from '../analytics/metrics';
import { guidedFixture } from '../guided/fixture';
import { packExercises, preparationWeights, skillProgress } from './skills';
import { checkedSnapshot, content, snapshotDelta } from '../sync/snapshot';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { db } from '../db/database';
import { withoutGeneration } from '../test-fixtures';
import { recentPacks, sessionHref } from '../guided/activity';

const fixture = guidedFixture(3, false);
const words = fixture.words;
const packId = fixture.packs[0].id;
const word = words[0];
const timestamp = (order: number) => new Date(Date.UTC(2026, 0, 1, 0, order)).toISOString();
const attempt = (changes: Partial<Attempt> = {}, order = 0): Attempt => ({
  id: 'a' + order,
  sessionId: 's',
  vocabularyId: word.id,
  questionId: 'q',
  exercise: 'ja-en-type',
  variant: '',
  skill: 'meaning',
  prompt: '',
  expected: ['answer'],
  answer: 'answer',
  result: 'correct',
  hint: false,
  reveal: false,
  durationMs: 1,
  timestamp: timestamp(order),
  ...changes,
});
const example: Example = {
  id: 'example',
  japanese: word.japanese + 'です。',
  translation: 'An authored translation.',
  vocabularyIds: [word.id],
  targetVocabularyId: word.id,
  targetSurface: word.japanese,
  contextMeanings: ['context meaning'],
  segments: [
    { text: word.japanese, blank: true, acceptedAnswers: [word.japanese] },
    { text: 'です。', blank: false, acceptedAnswers: [] },
  ],
  distractors: ['犬'],
};
const success = (exercise: Attempt['exercise'], changes: Partial<Attempt> = {}) =>
  attempt({
    exercise,
    skill: registry[exercise].skill,
    ...(exercise === 'mental'
      ? { assessment: 'knew', result: 'self-assessed', readingAssisted: false, reveal: true }
      : {}),
    ...changes,
  });

describe('pack preparation', () => {
  it('counts unfinished words directly, including partial and unintroduced words', () => {
    const complete = words.flatMap((w) =>
      packExercises.map((exercise) => success(exercise, { vocabularyId: w.id })),
    );
    const evidence = complete.filter(
      (a) =>
        a.vocabularyId === words[0].id ||
        (a.vocabularyId === words[1].id && a.exercise !== 'reading'),
    );
    const partial = packPreparation(words, evidence);
    expect(partial.entries[0].percent).toBe(100);
    expect(partial.entries[1].percent).toBeGreaterThan(50);
    expect(partial.entries[2].percent).toBe(0);
    expect(remainingWords(partial)).toBe('2 of 3 words remaining');
    expect(remainingWords(packPreparation(words, complete))).toBe('All words ready');
    expect(remainingWords(packPreparation([], []))).toBe('');
    expect(remainingWords(packPreparation(words.slice(0, 1), []))).toBe('1 of 1 word remaining');
  });
  it('uses nine active weights and keeps retired evidence out of preparation and session gains', () => {
    expect(preparationWeights).toEqual({
      matching: 5,
      'ja-en-choice': 4,
      'en-ja-choice': 5,
      'ja-en-type': 14,
      'word-building': 15,
      reading: 14,
      mental: 20,
      'sentence-completion': 16,
      'sentence-choice': 7,
    });
    expect(Object.values(preparationWeights).reduce((sum, weight) => sum + weight, 0)).toBe(100);
    expect(packExercises).toHaveLength(9);
    const retired = success('context-meaning', { sessionId: 'old' });
    expect(wordMetrics([retired]).profiles.understanding.accuracy).toBe(1);
    expect(packPreparation(words, [retired], [example], 'old').sessionGain).toBe(0);
    expect(
      packPreparation(words, [retired, success('mental')], [example]).entries[0],
    ).toMatchObject({
      applicable: 9,
      percent: 20,
      remaining: expect.arrayContaining(['ja-en-type', 'reading']),
    });
  });

  it('renormalizes against only applicable exercises and keeps full precision', () => {
    const noScaffold = { ...example, distractors: undefined };
    const [entry] = packPreparation(words, [success('ja-en-type')], [noScaffold]).entries;
    expect(entry.applicable).toBe(8);
    expect(entry.percent).toBe(1400 / 93);
    const all = packExercises.map((id) => success(id));
    expect(packPreparation(words, all, [noScaffold]).entries[0].percent).toBe(100);
    expect(packPreparation(words, all).entries[0]).toMatchObject({ applicable: 7, percent: 100 });
  });

  it.each(packExercises)(
    'requires its own valid %s evidence, including historical successes',
    (exercise) => {
      const all = packExercises.map((id) => success(id));
      const missing = all.filter((a) => a.exercise !== exercise);
      expect(packPreparation(words, all, [example]).entries[0].percent).toBe(100);
      expect(packPreparation(words, missing, [example]).entries[0]).toMatchObject({
        remaining: [exercise],
        percent: 100 - preparationWeights[exercise],
      });
      expect(
        packPreparation(words, [...missing, ...missing], [example]).entries[0].percent,
      ).toBeLessThan(100);
    },
  );

  it.each<Partial<Attempt>>([
    { hint: true },
    { readingAssisted: true },
    { audioAssisted: true },
    { result: 'self-assessed' },
    { result: 'revealed' },
    { result: 'skipped' },
    { result: 'incorrect' },
    { result: 'manual' },
    { phase: 'corrective' },
    { phase: 'followup' },
    { equivalent: true },
    { preparationSupport: true },
  ])('does not credit ineligible checked evidence (%j)', (changes) => {
    expect(skillProgress([attempt(changes)]).size).toBe(0);
  });

  it('uses the first initial observation and keeps mental recall separate from checked answers', () => {
    expect(skillProgress([attempt({ result: 'incorrect' }), attempt({}, 1)]).size).toBe(0);
    expect(
      skillProgress([attempt({ result: 'incorrect' }), attempt({ sessionId: 'next' }, 1)]).has(
        'ja-en-type',
      ),
    ).toBe(true);
    const mental = success('mental');
    expect([...skillProgress([mental])]).toEqual(['mental']);
    for (const changes of [
      { assessment: 'partial' },
      { readingAssisted: undefined },
      { audioAssisted: true },
      { recallDirection: 'reading' },
    ] as Partial<Attempt>[])
      expect(skillProgress([{ ...mental, ...changes }]).size).toBe(0);
  });

  it('omits unavailable context, kana-only reading, undersized pools and ambiguous prompts', () => {
    const kana = { ...word, japanese: 'ねこ', reading: 'ねこ' };
    expect(packPreparation([kana], []).entries[0].remaining).toEqual([
      'ja-en-type',
      'word-building',
      'mental',
    ]);
    const homograph = {
      ...words[1],
      japanese: word.japanese,
      meanings: ['different meaning'],
      reading: 'べつ',
    };
    const synonym = { ...words[2], meanings: word.meanings };
    expect(packPreparation([word, homograph, synonym], []).entries[0].remaining).toEqual([
      'ja-en-type',
      'mental',
    ]);
  });

  it('targets incomplete combinations, uses real matching support when necessary and samples finished packs uniformly', () => {
    const history = words.flatMap((w) =>
      packExercises
        .filter((id) => w.id !== word.id || id !== 'matching')
        .map((id) => success(id, { vocabularyId: w.id })),
    );
    const config = preparationConfig(defaultConfig, packId, words, history, [example]);
    expect(config.wordIds).toEqual([word.id]);
    const [question, ...rest] = generateQuestions([word], config, 14, undefined, {
      attempts: history,
      examples: [example],
      packWords: words,
    });
    expect(rest).toHaveLength(0);
    expect(question.exercise).toBe('matching');
    expect(question.targets[0].id).toBe(word.id);
    expect(question.targets).toHaveLength(3);
    expect(question.matchingSupportIds).toEqual(question.targets.slice(1).map((word) => word.id));

    const practice = packPracticeConfig(defaultConfig, packId, false);
    const first = new Set<string>();
    const types = new Set<string>();
    for (let seed = 0; seed < 24; seed++) {
      const questions = generateQuestions(words, practice, seed, undefined, {
        attempts: history,
        examples: [example],
      });
      first.add(questions[0].targets[0].id);
      expect(
        new Set(
          questions
            .flatMap((q) => q.targets.filter((w) => !q.matchingSupportIds?.includes(w.id)))
            .slice(0, words.length)
            .map((w) => w.id),
        ).size,
      ).toBe(words.length);
      questions.forEach((q) => types.add(q.exercise));
    }
    expect(first.size).toBe(words.length);
    expect([...types].sort()).toEqual([...packExercises].sort());
    expect(words.map((w) => vocabularyWeight(w, wordMetrics(history), practice))).toEqual([
      1, 1, 1,
    ]);
  });

  it('draws on an eleventh word when shared matching support would leave the session short (#26)', () => {
    const members = guidedFixture(12, false).words;
    const support = members.at(-1)!;
    const targets = members.slice(0, -1).map((w) => ({ ...w, meanings: ['shared meaning'] }));
    const pack = [...targets, support];
    const history = pack.flatMap((w) =>
      packExercises
        .filter((id) => id !== 'matching' || w.id === support.id)
        .map((id) => success(id, { vocabularyId: w.id })),
    );
    const config = preparationConfig(defaultConfig, packId, pack, history);
    const questions = generateQuestions(targets, config, 14, undefined, {
      attempts: history,
      packWords: pack,
    });
    expect(questions).toHaveLength(10);
    expect(questions.every((q) => q.matchingSupportIds?.[0] === support.id)).toBe(true);
    expect(new Set(questions.flatMap((q) => q.targets.map((w) => w.id))).size).toBe(11);
  });

  it('preserves old readiness and official history without granting new evidence the legacy shortcut', () => {
    const legacy = words.flatMap((w) => [
      attempt({ vocabularyId: w.id }),
      success('en-ja-type', { vocabularyId: w.id, sessionId: 'second' }),
    ]);
    const hasExam = [{ officialExam: { packId, contents: packContents(words, []) } }] as Session[];
    expect(packExamUnlocked(packId, words, legacy, [], true, 0)).toBe(true);
    expect(packExamUnlocked(packId, words, legacy, [], false, 0)).toBe(false);
    expect(
      packExamUnlocked(
        packId,
        words,
        legacy.map((a) => ({ ...a, progressionPolicy: 'skills-v1' })),
        [],
        true,
        0,
      ),
    ).toBe(false);
    expect(packExamUnlocked(packId, words, [], hasExam, true, 0)).toBe(true);
    expect(packExamUnlocked(packId, words, [], [], true, words.length)).toBe(true);
  });
});

describe('difficulty and recovery', () => {
  const miss = (order: number) => attempt({ result: 'incorrect' }, order);
  const wins = (...orders: number[]) => orders.map((order) => attempt({}, order));
  it('recovers via three independent checks in the weak skill, excluding easy recognition and corrective answers', () => {
    const history = [
      miss(0),
      attempt({ readingAssisted: true }, 1),
      ...[2, 3, 4].map((order) =>
        attempt({ exercise: 'ja-en-choice', skill: 'recognition' }, order),
      ),
      attempt({ phase: 'corrective' }, 5),
      ...wins(6, 7),
    ];
    expect(wordMetrics(history).weak).toBe(true);
    expect(wordMetrics([...history, ...wins(8)]).weak).toBe(false);
    expect(wordMetrics([...history, ...wins(8), miss(9), miss(10)]).weak).toBe(true);
    expect(wordMetrics([miss(0), ...wins(1, 2, 3, 4), miss(5)]).weak).toBe(false);
  });

  it.each([true, false, undefined])(
    'retains the manual choice %s through backup and sync and uses only later success',
    async (enabled) => {
      const marked = {
        ...word,
        manuallyDifficult: true,
        difficultyRecovery: enabled === undefined ? undefined : { enabled, markedAt: timestamp(4) },
      };
      await db.words.put(marked);
      await db.packs.bulkPut(fixture.packs);
      const backup = await createBackup();
      const saved = checkedSnapshot(backup);
      await restoreBackup(saved);
      const [restored] = await db.words.toArray();
      expect(restored.difficultyRecovery).toEqual(marked.difficultyRecovery);
      expect(content(backup)).toBe(content({ ...backup, version: 7 }));
      expect(snapshotDelta({ ...saved, words: [] }, saved).tables.words.upsert).toContainEqual(
        restored,
      );
      expect(manualDifficulty(restored, wordMetrics(wins(0, 1, 2, 4, 5, 6)))).toBe(true);
      const recovered = wordMetrics(wins(0, 1, 2, 5, 6, 7));
      expect(effectiveDifficulty(restored, recovered)).toBe(enabled !== true);
      expect(
        selectPool([restored], wins(0, 1, 2, 5, 6, 7), { ...defaultConfig, selection: 'weak' }),
      ).toHaveLength(enabled === true ? 0 : 1);
      expect(
        validateBackup({
          ...withoutGeneration(saved),
          version: 7,
          words: [{ ...restored, difficultyRecovery: undefined }],
        }).words[0].manuallyDifficult,
      ).toBe(true);
    },
  );
});

it('persists pack origin and recency while pack-filtered unrestricted practice stays in Practice', async () => {
  await db.packs.bulkPut(fixture.packs);
  await db.words.bulkPut(words);
  const session = await startSession(packPracticeConfig(defaultConfig, packId, false));
  const saved = checkedSnapshot(await createBackup());
  await restoreBackup(saved);
  expect(sessionHref((await db.sessions.get(session.id))!)).toContain(`/packs/${packId}/session`);
  expect(recentPacks(await db.packs.toArray(), [], new Map(), true).map((pack) => pack.id)).toEqual(
    [packId],
  );
  const ordinary = { ...session, config: { ...defaultConfig, packIds: [packId] } };
  expect(sessionHref(ordinary)).toContain('/practice?session=');
  expect(recentPacks(fixture.packs, [ordinary], new Map(), true)).toEqual([]);
});

it('scores all planned targets and never completes an unanswered exam', () => {
  const session = {
    id: 's',
    config: defaultConfig,
    status: 'completed',
    questions: [
      { id: 'q', targets: [word] },
      { id: 'unanswered', targets: [word] },
    ],
  } as Session;
  expect(examResult(session, [attempt()])).toMatchObject({
    score: 50,
    correct: 1,
    unanswered: 1,
    complete: false,
    grade: 'F',
  });
});

describe('official exam scoring (F01, F04)', () => {
  const exam = (
    results: (Attempt['result'] | undefined)[],
    status: Session['status'] = 'completed',
  ) => {
    const session = {
      id: 'exam',
      config: defaultConfig,
      status,
      officialExam: { packId, contents: packContents(words, []) },
      startedAt: timestamp(0),
      questions: results.map((_, i) => ({ id: 'q' + i, targets: [word] })),
    } as Session;
    const answers = results.flatMap((result, i) =>
      result ? [attempt({ sessionId: 'exam', questionId: 'q' + i, result }, i)] : [],
    );
    return { session, answers, result: examResult(session, answers) };
  };
  const repeat = <T>(n: number, value: T) => Array.from({ length: n }, () => value);

  it('scores explicit skips as incorrect and passes a fully submitted exam at exactly 90%', () => {
    const { result } = exam([...repeat(9, 'correct' as const), 'skipped']);
    expect(result).toMatchObject({ correct: 9, incorrect: 0, skipped: 1, unanswered: 0 });
    expect(result).toMatchObject({ score: 90, grade: 'A', complete: true });
    expect(examPassed(result)).toBe(true);
    expect(officialExamStatus(result)).toBe('Exam passed');
  });

  it('distinguishes incorrect, skipped and unanswered targets', () => {
    const { result } = exam(['correct', 'incorrect', 'skipped', undefined, 'revealed']);
    expect(result).toMatchObject({ correct: 1, incorrect: 1, skipped: 1, unanswered: 2 });
    expect(result.score).toBe(20);
    expect(result.complete).toBe(false);
  });

  it('keeps a prematurely finished exam ineligible even above the threshold', () => {
    const { result } = exam([...repeat(19, 'correct' as const), undefined]);
    expect(result.score).toBe(95);
    expect(result.complete).toBe(false);
    expect(examPassed(result)).toBe(false);
    expect(officialExamStatus(result)).toBe('Submitted incomplete');
    expect(officialExamStatus(result, true)).toBe('Exam in progress');
    expect(exam(repeat(4, 'correct' as const), 'active').result.complete).toBe(false);
  });

  it('marks the pack learned from a submitted exam with skips at the threshold', () => {
    const { session, answers } = exam([...repeat(9, 'correct' as const), 'skipped']);
    const history = packExamHistory(packId, words, [], [session], new Map([['exam', answers]]));
    expect(history.learned).toBe(true);
    const failed = exam([...repeat(8, 'correct' as const), 'skipped', 'skipped']);
    expect(
      packExamHistory(packId, words, [], [failed.session], new Map([['exam', failed.answers]]))
        .learned,
    ).toBe(false);
  });

  it('never displays a below-threshold score as reaching it (188/209)', () => {
    const { result } = exam([
      ...repeat(188, 'correct' as const),
      ...repeat(21, 'incorrect' as const),
    ]);
    expect(result.score).toBeCloseTo(89.952, 3);
    expect(formatScore(result.score)).toBe('89.9');
    expect(result.grade).toBe('B');
    expect(examPassed(result)).toBe(false);
    expect(officialExamStatus(result)).toBe('Exam not passed');
  });

  it('keeps exact grade boundaries and formats exact scores unchanged', () => {
    expect([95, 94.99, 90, 89.99, 80, 79.99, 70, 69.99, 60, 59.99, 0].map(examGrade)).toEqual([
      'S',
      'A',
      'A',
      'B',
      'B',
      'C',
      'C',
      'D',
      'D',
      'F',
      'F',
    ]);
    for (const [correct, total, shown] of [
      [189, 210, '90.0'],
      [19, 20, '95.0'],
      [723, 1000, '72.3'],
      [1, 3, '33.3'],
      [2, 3, '66.6'],
      [209, 209, '100.0'],
      [0, 5, '0.0'],
    ] as const)
      expect(formatScore((correct * 100) / total)).toBe(shown);
    // Every score up to 400 questions, collected and asserted once: about 240,000 separate
    // expect calls exceeded the 5 s test timeout on a loaded CI runner (A67).
    const violations: string[] = [];
    for (let total = 1; total <= 400; total++)
      for (let correct = 0; correct <= total; correct++) {
        const score = (correct * 100) / total;
        const shown = Number(formatScore(score));
        if (
          !(shown <= score + 1e-9) ||
          !(score - shown < 0.1) ||
          examGrade(shown) !== examGrade(score)
        )
          violations.push(`${correct}/${total}: ${score} shown as ${shown}`);
      }
    expect(violations).toEqual([]);
  });

  it('never rounds accuracy up to a threshold', () => {
    expect(percent(0.8495)).toBe('84%');
    expect(percent(0.85)).toBe('85%');
    expect(percent(2 / 3)).toBe('66%');
    expect(percent(0.29)).toBe('29%');
    expect(percent(null)).toBe('Not assessed');
  });
});

it('distinguishes edited contents while ignoring pack word order', () => {
  expect(packContents(words, [])).toBe(packContents([...words].reverse(), []));
  expect(packContents(words, [])).not.toBe(
    packContents([{ ...word, meanings: ['Changed'] }, ...words.slice(1)], []),
  );
});

describe('official exam content validity (F03)', () => {
  const sentence = (id: string, changes: Partial<Example> = {}): Example => ({
    id,
    japanese: `${word.japanese}がある。`,
    translation: 'There is one.',
    vocabularyIds: [word.id],
    targetVocabularyId: word.id,
    targetSurface: word.japanese,
    segments: [
      { text: word.japanese, blank: true, acceptedAnswers: [word.japanese] },
      { text: 'がある。', blank: false, acceptedAnswers: [] },
    ],
    ...changes,
  });
  const authored = [sentence('s1')];
  const saved = packContents(words, authored);
  const legacy = JSON.stringify(JSON.parse(packContents(words, [])).slice(0, -1));

  it('invalidates the exam when tested sentence content changes', () => {
    expect(currentExamContents(saved, words, authored)).toBe(true);
    expect(currentExamContents(saved, [...words].reverse(), [...authored].reverse())).toBe(true);
    for (const changed of [
      { translation: 'Something else exists.' },
      {
        japanese: `${word.japanese}がいる。`,
        segments: [
          { text: word.japanese, blank: true, acceptedAnswers: [word.japanese] },
          { text: 'がいる。', blank: false, acceptedAnswers: [] },
        ],
      },
      {
        segments: [
          { text: word.japanese, blank: true, acceptedAnswers: [word.japanese, 'かわ'] },
          { text: 'がある。', blank: false, acceptedAnswers: [] },
        ],
      },
    ])
      expect(currentExamContents(saved, words, [sentence('s1', changed)])).toBe(false);
    expect(currentExamContents(saved, words, [...authored, sentence('s2')])).toBe(false);
    expect(currentExamContents(saved, words, [])).toBe(false);
  });

  it('ignores content the exam cannot test', () => {
    const untested = [
      sentence('s1', { explanation: 'Note', distractors: ['x'], tiles: ['a'] }),
      // Basic examples without a blank and sentences for other words are not tested.
      sentence('basic', { segments: [], targetSurface: undefined, targetVocabularyId: undefined }),
      sentence('other', {
        targetVocabularyId: 'not-in-pack',
        vocabularyIds: ['not-in-pack', word.id],
      }),
    ];
    expect(currentExamContents(saved, words, untested)).toBe(true);
  });

  it('keeps word-only fingerprints saved before F03 current until their words change', () => {
    expect(legacy.startsWith('[[')).toBe(true);
    expect(currentExamContents(legacy, words, authored)).toBe(true);
    expect(currentExamContents(legacy, words, [])).toBe(true);
    expect(
      currentExamContents(legacy, [{ ...word, reading: 'changed' }, ...words.slice(1)], authored),
    ).toBe(false);
    expect(currentExamContents(undefined, words, authored)).toBe(false);
  });

  it('keeps earned exam access and the learned result for current legacy and new records', () => {
    for (const contents of [legacy, saved]) {
      const session = {
        id: 'exam',
        status: 'completed',
        config: defaultConfig,
        startedAt: timestamp(0),
        officialExam: { packId, contents },
        questions: [{ id: 'q', targets: [word] }],
      } as Session;
      const answers = [attempt({ sessionId: 'exam' })];
      expect(packExamUnlocked(packId, words, [], [session], true, 0)).toBe(true);
      expect(
        packExamHistory(packId, words, authored, [session], new Map([['exam', answers]])).learned,
      ).toBe(true);
    }
  });

  it('keeps earned access after a sentence edit while the earlier result becomes outdated', () => {
    const changed = [sentence('s1', { translation: 'Changed.' })];
    for (const contents of [legacy, saved]) {
      const session = {
        id: 'exam',
        status: 'completed',
        config: defaultConfig,
        startedAt: timestamp(0),
        officialExam: { packId, contents },
        questions: [{ id: 'q', targets: [word] }],
      } as Session;
      const answers = new Map([['exam', [attempt({ sessionId: 'exam' })]]]);
      // The sentence was edited, added or removed and preparation is no longer complete
      // (0 of the pack ready), yet access stays earned because the vocabulary is unchanged.
      expect(packExamUnlocked(packId, words, [], [session], true, 0)).toBe(true);
      // A current fingerprint's result becomes outdated; a legacy word-only one never
      // recorded sentences and stays current while its words are unchanged.
      for (const examples of [changed, [], [...authored, sentence('s2')]])
        expect(packExamHistory(packId, words, examples, [session], answers).learned).toBe(
          contents === legacy,
        );
      // Introductions and membership rules still apply.
      expect(packExamUnlocked(packId, words, [], [session], false, 0)).toBe(false);
      expect(packExamUnlocked('other-pack', words, [], [session], true, 0)).toBe(false);
    }
    // A new fingerprint whose result no longer matches is outdated: not learned, not current.
    const session = {
      id: 'exam',
      status: 'completed',
      config: defaultConfig,
      startedAt: timestamp(0),
      officialExam: { packId, contents: saved },
      questions: [{ id: 'q', targets: [word] }],
    } as Session;
    const history = packExamHistory(
      packId,
      words,
      changed,
      [session],
      new Map([['exam', [attempt({ sessionId: 'exam' })]]]),
    );
    expect(history.learned).toBe(false);
    expect(history.history[0].currentContents).toBe(false);
  });

  it('does not extend earned access to newly added or edited vocabulary', () => {
    const session = { id: 'exam', officialExam: { packId, contents: saved } } as Session;
    const added: Word = { ...word, id: 'added-word', japanese: '新語', reading: 'しんご' };
    expect(packExamUnlocked(packId, [...words, added], [], [session], true, 0)).toBe(false);
    expect(
      packExamUnlocked(
        packId,
        [{ ...word, meanings: ['changed'] }, ...words.slice(1)],
        [],
        [session],
        true,
        0,
      ),
    ).toBe(false);
    expect(
      packExamUnlocked(
        packId,
        words,
        [],
        [{ id: 'x', officialExam: { packId, contents: 'not json' } } as Session],
        true,
        0,
      ),
    ).toBe(false);
  });
});

it('credits earlier typing toward the replacement without merging the performance evidence', () => {
  const historical = success('en-ja-type', { sessionId: 'earlier' });
  const building = success('word-building', { sessionId: 'current' });
  expect(packPreparation(words, [historical]).entries[0]).toEqual(
    packPreparation(words, [building]).entries[0],
  );
  expect(packPreparation(words, [historical, building]).entries[0]).toEqual(
    packPreparation(words, [historical]).entries[0],
  );
  const misses = [0, 1].map((i) =>
    attempt(
      {
        exercise: 'en-ja-type',
        skill: 'production',
        result: 'incorrect',
      },
      i,
    ),
  );
  const results = [
    ...misses,
    ...[2, 3, 4].map((i) =>
      attempt(
        {
          exercise: 'word-building',
          skill: 'construction',
          sessionId: 'build-' + i,
        },
        i,
      ),
    ),
  ];
  const metrics = wordMetrics(results);
  expect(metrics.profiles.production.accuracy).toBe(0);
  expect(metrics.profiles.construction.accuracy).toBe(1);
  expect(metrics.weakSkills.production).toBe(false);
  expect(metrics.weak).toBe(false);
  expect(metrics.recoveryStartedAt).toBeUndefined();
});

it('attributes progress only to current session evidence under the same eligibility', () => {
  const [, zero, untouched] = words;
  const sessionId = 'result';
  const base = [
    attempt({ exercise: 'reading', vocabularyId: word.id, sessionId: 'synced' }, 1),
    attempt(
      { exercise: 'matching', vocabularyId: untouched.id, preparationSupport: true, sessionId },
      2,
    ),
  ];
  const first = attempt({ vocabularyId: word.id, sessionId }, 3);
  const failure = attempt({ vocabularyId: zero.id, sessionId, result: 'incorrect' }, 4);
  const retry = attempt({ vocabularyId: zero.id, sessionId, phase: 'corrective' }, 5);
  const repeat = attempt({ vocabularyId: word.id, sessionId }, 6);
  const result = packPreparation(
    words,
    [...base, first, failure, retry, repeat],
    [example],
    sessionId,
  );
  expect(result.wordProgress.map(({ word, change }) => [word.id, change])).toEqual([
    [word.id, 14],
    [zero.id, 0],
  ]);
  expect(result.sessionGain).toBeCloseTo(14 / words.length);
  expect(result.wordProgress[0].percent).toBe(result.entries[0].percent);
  expect(
    packPreparation(words, [...base, failure, retry], [example], sessionId).wordProgress.map(
      ({ word }) => word.id,
    ),
  ).toEqual([zero.id]);
  expect(
    packPreparation(words, [...base, first, failure], [example], sessionId).wordProgress,
  ).toEqual(result.wordProgress);
  expect(result.entries.find((entry) => entry.word.id === untouched.id)?.percent).toBe(0);
});

it('attributes only newly completed requirements across the full active pack', () => {
  const members = guidedFixture(100, false).words;
  const [first, second, third, support] = members;
  const sessionId = 'result';
  const base = [attempt({ vocabularyId: third.id, sessionId: 'earlier' }, 1)];
  const checked = [
    attempt({ vocabularyId: first.id, sessionId, automaticResult: 'incorrect' }, 2),
    attempt({ vocabularyId: second.id, sessionId, exercise: 'matching' }, 3),
    attempt({ vocabularyId: third.id, sessionId }, 4),
    attempt(
      { vocabularyId: support.id, sessionId, exercise: 'matching', preparationSupport: true },
      5,
    ),
    attempt({ vocabularyId: support.id, sessionId, automaticResult: 'incorrect', hint: true }, 6),
  ];
  const result = packPreparation(members, [...base, ...checked], [], sessionId);
  const [manual, matching, previous, assisted] = result.wordProgress;
  expect(manual.change).toBeGreaterThan(0);
  expect(matching.change).toBeGreaterThan(0);
  expect(previous.change).toBe(0);
  expect(assisted.change).toBe(0);
  expect(result.sessionGain).toBeCloseTo((manual.change + matching.change) / 100);
  expect(result.sessionGain).toBeGreaterThan(0);
  expect(result.sessionGain).toBeLessThan(1);
  expect(packPreparation(members, [...base, ...checked.slice(2)], [], sessionId).sessionGain).toBe(
    0,
  );
});

it('attributes a resumed introduction across its practice sessions and excludes later evidence from gains', () => {
  const [newest, earlier, support] = words;
  const first = attempt({ vocabularyId: newest.id, sessionId: 'initial' }, 2);
  const resumed = attempt(
    { vocabularyId: earlier.id, sessionId: 'resumed', exercise: 'reading' },
    3,
  );
  const result = packPreparation(
    words,
    [
      attempt({ vocabularyId: newest.id, sessionId: 'historical', exercise: 'reading' }, 1),
      first,
      resumed,
      attempt(
        {
          vocabularyId: support.id,
          sessionId: 'resumed',
          exercise: 'matching',
          preparationSupport: true,
        },
        3,
      ),
      attempt({ vocabularyId: newest.id, sessionId: 'resumed' }, 4),
      attempt({ vocabularyId: earlier.id, sessionId: 'later', exercise: 'reading' }, 5),
    ],
    [example],
    { sessionIds: new Set(['initial', 'resumed']), through: attempt({}, 4).timestamp },
  );
  expect(result.wordProgress.map(({ word }) => word.id)).toEqual([newest.id, earlier.id]);
  expect(result.wordProgress[0].change).toBe(14);
  expect(result.wordProgress[0].percent).toBeGreaterThan(result.wordProgress[0].change);
  expect(result.wordProgress[1].change).toBeGreaterThan(0);
  expect(result.wordProgress[1].change).toBe(result.wordProgress[1].percent);
});
