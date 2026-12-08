import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { db, KotobaDB } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  independent,
  type Attempt,
  type Config,
  type Example,
  exampleSchema,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { installContextExamples } from '../domain/contextExamples';
import { generateQuestions, startSession, submitAnswer, advance, adaptiveExercise } from './engine';
import { registry, seeded } from './exercises';
import { attempt } from '../test-fixtures';
import { dimension, wordMetrics, confusions, metricsByWord } from '../analytics/metrics';
import {
  commitImport,
  previewRows,
  createBackup,
  validateBackup,
  restoreBackup,
} from '../transfer/files';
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

describe('coverage and continuation', () => {
  it('covers every target before repetition, without duplicate word objects for weights', () => {
    const pool = words.slice(0, 20);
    const history = [
      attempt(1, { vocabularyId: pool[0].id, result: 'incorrect' }),
      attempt(2, { vocabularyId: pool[0].id, result: 'incorrect' }),
    ];
    for (let seed = 0; seed < 20; seed++) {
      const q = generateQuestions(pool, { ...manual, count: 40 }, seed, undefined, {
        attempts: history,
      });
      expect(new Set(q.slice(0, 20).flatMap((q) => q.targets.map((w) => w.id))).size).toBe(20);
      expect(new Set(q.slice(20).flatMap((q) => q.targets.map((w) => w.id))).size).toBe(20);
    }
  });
  it('weights order explicitly while preserving complete coverage', () => {
    const pool = words.slice(0, 3);
    const history = [
      attempt(1, { vocabularyId: pool[0].id, result: 'incorrect' }),
      attempt(2, { vocabularyId: pool[0].id, result: 'incorrect' }),
      attempt(3, { vocabularyId: pool[1].id }),
      attempt(4, { vocabularyId: pool[2].id }),
    ];
    let weakFirst = 0;
    for (let seed = 0; seed < 300; seed++)
      if (
        generateQuestions(pool, { ...manual, count: 1, selection: 'mixed' }, seed, undefined, {
          attempts: history,
        })[0].targets[0].id === pool[0].id
      )
        weakFirst++;
    expect(weakFirst).toBeGreaterThan(140);
  });
  it('covers all missed words and carries unfinished coverage between unlimited batches', async () => {
    const s = await startSession({
      ...manual,
      selection: 'random',
      unlimited: true,
      count: 12,
      wordIds: words.slice(0, 20).map((w) => w.id),
    });
    for (const q of s.questions) {
      await submitAnswer(s.id, q.targets[0].id, q.expected[0], options);
      await advance(s.id);
    }
    const saved = (await db.sessions.get(s.id))!;
    expect(new Set(saved.questions.slice(0, 20).map((q) => q.targets[0].id)).size).toBe(20);
    const targeted = generateQuestions(words.slice(0, 20), { ...manual, count: 20 }, 2);
    expect(new Set(targeted.map((q) => q.targets[0].id)).size).toBe(20);
  });
  it('completes an unlimited unpracticed pool when exhausted', async () => {
    const s = await startSession({
      ...manual,
      unlimited: true,
      selection: 'unpracticed',
      wordIds: [words[0].id],
    });
    for (const q of s.questions) {
      await submitAnswer(s.id, q.targets[0].id, q.expected[0], options);
      await advance(s.id);
    }
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
  });
  it('completes an unlimited weak pool after its evidence improves', async () => {
    await db.attempts.bulkPut([
      attempt(1, { vocabularyId: words[0].id, result: 'incorrect' }),
      attempt(2, { vocabularyId: words[0].id, result: 'incorrect' }),
    ]);
    const s = await startSession({
      ...manual,
      unlimited: true,
      selection: 'weak',
      wordIds: [words[0].id],
    });
    for (let i = 0; i < 20; i++) {
      const current = (await db.sessions.get(s.id))!;
      if (current.status !== 'active') break;
      const q = current.questions[current.index];
      await submitAnswer(s.id, q.targets[0].id, q.expected[0], options);
      await advance(s.id);
    }
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
  });
  it('allows an unavailable exercise in a usable mixed session', () => {
    const q = generateQuestions(
      [words[34]],
      { ...manual, count: 2, exercises: ['reading', 'ja-en-type', 'matching'] },
      1,
    );
    expect(q.every((q) => q.exercise === 'ja-en-type')).toBe(true);
  });
});

describe('adaptive objectives and conservative evidence', () => {
  it('does not repeat introductions or identical adjacent exercises in a tiny adaptive pool', () => {
    const q = generateQuestions([words[0]], { ...defaultConfig, count: 12 }, 1);
    expect(q.filter((x) => x.exercise === 'introduction')).toHaveLength(1);
    expect(
      q.every(
        (x, i) =>
          i === 0 ||
          x.exercise !== q[i - 1].exercise ||
          x.recallDirection !== q[i - 1].recallDirection,
      ),
    ).toBe(true);
    expect(
      generateQuestions(
        [words[0]],
        { ...defaultConfig, unlimited: true, selection: 'unpracticed' },
        1,
      ),
    ).toHaveLength(1);
  });
  it('introduces unknown vocabulary and honors self-reported familiarity without objective credit', async () => {
    const s = await startSession({ ...defaultConfig, count: 6 });
    expect(s.questions[0].exercise).toBe('introduction');
    const a = await submitAnswer(s.id, s.questions[0].targets[0].id, '', {
      ...options,
      known: true,
    });
    expect(a?.known).toBe(true);
    expect(independent(a!)).toBe(false);
    const saved = (await db.sessions.get(s.id))!;
    const followup = saved.questions.find((q) => q.retryOf === s.questions[0].id)!;
    expect(followup.exercise).toBe('ja-en-type');
    expect(saved.questions.indexOf(followup)).toBe(4);
  });
  it('uses recognition for unfamiliar words and objective-specific independent retrieval for familiar words', () => {
    const ids = ['introduction', 'ja-en-choice', 'ja-en-type', 'word-building', 'reading'] as const;
    const studied = [attempt(1, { phase: 'introduction', result: 'revealed', reveal: true })];
    const known = [attempt(1, { phase: 'introduction', result: 'studied', known: true })];
    const draws = (history: Attempt[], objective: Config['objective']) =>
      Array.from({ length: 128 }, (_, seed) =>
        adaptiveExercise(
          words[0],
          [...ids],
          { ...defaultConfig, objective },
          history,
          seeded(seed),
        ),
      );
    const unfamiliar = draws(studied, 'balanced');
    const familiar = draws(known, 'balanced');
    expect(unfamiliar.filter((id) => id === 'ja-en-choice').length).toBeGreaterThan(64);
    expect(familiar.filter((id) => id === 'ja-en-choice').length).toBeLessThan(20);
    expect(
      draws(known, 'production').filter((id) => id === 'word-building').length,
    ).toBeGreaterThan(64);
    expect(draws(known, 'comprehension')).not.toContain('word-building');
  });
  it('inserts a bounded delayed corrective retry and prevents duplicate retry submission', async () => {
    const s = await startSession({ ...manual, count: 8, maxRetries: 1, retryGap: 3 });
    const q = s.questions[0];
    await Promise.all([
      submitAnswer(s.id, q.targets[0].id, 'wrong', options),
      submitAnswer(s.id, q.targets[0].id, 'wrong', options),
    ]);
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.questions).toHaveLength(9);
    expect(saved.questions[4].retryOf).toBe(q.id);
    for (let i = 0; i < 4; i++) {
      await advance(s.id);
      const current = (await db.sessions.get(s.id))!;
      if (i < 3) {
        const next = current.questions[current.index];
        await submitAnswer(s.id, next.targets[0].id, next.expected[0], options);
      }
    }
    const retry = (await db.sessions.get(s.id))!.questions[4];
    const a = await submitAnswer(s.id, retry.targets[0].id, retry.expected[0], options);
    expect(a?.phase).toBe('corrective');
    expect(independent(a!)).toBe(false);
  });
  it('does not append immediate repeats to a short session', async () => {
    const s = await startSession({ ...manual, count: 2, maxRetries: 1 });
    await submitAnswer(s.id, s.questions[0].targets[0].id, 'wrong', options);
    expect((await db.sessions.get(s.id))?.questions).toHaveLength(2);
  });
  it('derives only justified historical dimensions and requires separate-session evidence', () => {
    expect(dimension(attempt(1))).toBe('meaning');
    expect(dimension(attempt(1, { exercise: 'en-ja-type' }))).toBe('production');
    const single = Array.from({ length: 30 }, (_, i) =>
      attempt(i, { skill: i % 2 ? 'recognition' : 'recall' }),
    );
    expect(wordMetrics(single).status).not.toBe('Strong');
    expect(wordMetrics(single.map((a) => ({ ...a, phase: 'corrective' }))).status).not.toBe(
      'Strong',
    );
    const grouped = metricsByWord(single);
    expect(grouped.get('w')?.count).toBe(30);
    expect(
      confusions([
        attempt(1, { result: 'incorrect', distractorId: 'other' }),
        attempt(2, { result: 'incorrect', distractorId: 'other' }),
      ])[0].count,
    ).toBe(2);
  });
  it('records mental recall separately and persists reveal state', async () => {
    const s = await startSession({ ...manual, count: 1, exercises: ['mental'] });
    const q = s.questions[0];
    expect(
      await submitAnswer(s.id, q.targets[0].id, '', { ...options, assessment: 'knew' }),
    ).toBeUndefined();
    await db.sessions.update(s.id, { mentalRevealedIds: [q.id] });
    db.close();
    await db.open();
    const a = await submitAnswer(s.id, q.targets[0].id, '', { ...options, assessment: 'knew' });
    expect(a?.assessment).toBe('knew');
    expect(independent(a!)).toBe(false);
    expect(a?.automaticResult).toBeUndefined();
    expect(wordMetrics([a!]).accuracy).toBeNull();
    expect(wordMetrics([a!]).bySkill.meaning).toHaveLength(0);
  });
  it('accepts a legitimate equivalent without crediting either vocabulary target', async () => {
    // Both forms can be built from the intended word's required tiles.
    const a = { ...words[0], japanese: '会社', meanings: ['company'] },
      b = { ...words[1], japanese: '社', meanings: ['company'] };
    await db.words.bulkPut([a, b]);
    const s = await startSession({
      ...manual,
      count: 1,
      wordIds: [a.id],
      exercises: ['word-building'],
    });
    const q = s.questions[0];
    const answer = await submitAnswer(s.id, q.targets[0].id, b.japanese, options);
    expect(answer?.result).toBe('correct');
    expect(answer?.equivalent).toBe(true);
    expect(independent(answer!)).toBe(false);
    expect(await db.attempts.where('vocabularyId').equals(b.id).count()).toBe(0);
  });
});

describe('authored context, transfer, migration and assessments', () => {
  it('keeps legacy sentence displays readable but rejects malformed authored contextual blanks', () => {
    const legacy = {
      id: 'legacy',
      japanese: '水です。',
      translation: 'It is water.',
      vocabularyIds: [words[0].id],
      segments: [{ text: '水', blank: true, acceptedAnswers: [] }],
    };
    expect(exampleSchema.parse(legacy).segments).toHaveLength(1);
    expect(() =>
      exampleSchema.parse({ ...legacy, targetVocabularyId: words[0].id, targetSurface: '水' }),
    ).toThrow();
  });
  it('evaluates explicit meanings, conjugations and kana without exposing the answer in a completion prompt', async () => {
    await installContextExamples();
    const e = (await db.examples.toArray()).find((e) => e.id === 'context-example-2')!;
    const w = (await db.words.get(e.targetVocabularyId!))!;
    const q = registry['sentence-completion'].generate(w, words, seeded(1), defaultConfig, 1, [e]);
    expect(q.prompt).toBe('毎朝、パンを＿＿＿。');
    expect(q.prompt).not.toContain('食べます');
    expect(registry['sentence-completion'].evaluate(q, 'タベマス')).toBe(true);
    expect(registry['sentence-completion'].evaluate(q, '食べた')).toBe(false);
    const meaning = registry['context-meaning'].generate(w, words, seeded(1), defaultConfig, 1, [
      e,
    ]);
    expect(registry['context-meaning'].evaluate(meaning, ' EAT ')).toBe(true);
    expect(registry['context-meaning'].evaluate(meaning, 'eating')).toBe(false);
  });
  it('remaps all sentence references when an imported duplicate updates an existing ID', async () => {
    const row = {
      id: 'incoming',
      japanese: words[0].japanese,
      reading: words[0].reading,
      meanings: '["water"]',
    };
    const e: Example = {
      id: 'sentence',
      japanese: '水です。',
      translation: 'It is water.',
      vocabularyIds: ['incoming'],
      targetVocabularyId: 'incoming',
      targetSurface: '水',
      contextMeanings: ['water'],
      segments: [
        { text: '水', blank: true, acceptedAnswers: ['水'] },
        { text: 'です。', blank: false, acceptedAnswers: [] },
      ],
    };
    const p = await previewRows([row], [e]);
    p.rows[0].action = 'update';
    p.rows[0].targetId = words[0].id;
    await commitImport(p);
    const saved = await db.examples.get('sentence');
    expect(saved?.vocabularyIds).toEqual([words[0].id]);
    expect(saved?.targetVocabularyId).toBe(words[0].id);
    expect(await db.words.get('incoming')).toBeUndefined();
  });
  it('rolls back vocabulary mutations when sentence validation or skipped references fail', async () => {
    const p = await previewRows(
      [{ id: 'new', japanese: '空', reading: 'そら', meanings: '["sky"]' }],
      [
        {
          id: 'broken',
          japanese: '空です。',
          translation: '',
          vocabularyIds: ['missing'],
          segments: [],
        },
      ],
    );
    await expect(commitImport(p)).rejects.toThrow(/skipped/);
    expect(await db.words.get('new')).toBeUndefined();
  });
  it('assessment uses distinct words, suppresses assistance and never retries', async () => {
    const s = await startSession({
      ...manual,
      mode: 'assessment',
      feedbackMode: 'deferred',
      unlimited: true,
      count: 50,
      wordIds: words.slice(0, 5).map((w) => w.id),
      maxRetries: 3,
      furigana: true,
    });
    expect(s.questions).toHaveLength(5);
    expect(s.config.unlimited).toBe(false);
    expect(s.config.furigana).toBe(false);
    expect(new Set(s.questions.map((q) => q.targets[0].id)).size).toBe(5);
    const q = s.questions[0];
    expect(
      await submitAnswer(s.id, q.targets[0].id, '', { ...options, result: 'revealed' }),
    ).toBeUndefined();
    expect(
      await submitAnswer(s.id, q.targets[0].id, q.expected[0], { ...options, hint: true }),
    ).toBeUndefined();
    await submitAnswer(s.id, q.targets[0].id, 'wrong', options);
    expect((await db.sessions.get(s.id))?.questions).toHaveLength(5);
  });
  it('deferred matching records one attempt per target without corrective repetition', async () => {
    const s = await startSession({
      ...manual,
      exercises: ['matching'],
      count: 2,
      mode: 'exam',
      feedbackMode: 'deferred',
      maxRetries: 3,
    });
    const q = s.questions[0];
    await submitAnswer(s.id, q.targets[0].id, q.targets[1].id, options);
    expect((await db.sessions.get(s.id))?.resolved).toEqual([q.targets[0].id]);
    await advance(s.id);
    await submitAnswer(s.id, q.targets[1].id, q.targets[0].id, options);
    await advance(s.id);
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
    expect(await db.attempts.count()).toBe(2);
  });
  it('round trips v2 backups and accepts v1 backups without clearing unrelated data on invalid restore', async () => {
    // Seeded starter words carry pack references, so include their real packs.
    for (const tag of ['everyday', 'gaming', 'software'])
      await db.packs.put({ id: `starter-${tag}`, name: tag, description: '', starter: true });
    await installContextExamples();
    const b = await createBackup();
    expect(b.version).toBe(13);
    expect(validateBackup({ ...b, version: 2 }).words).toHaveLength(b.words.length);
    expect(validateBackup({ ...b, version: 1 }).words).toHaveLength(b.words.length);
    await expect(restoreBackup({ ...b, version: 14 })).rejects.toThrow();
    expect(await db.words.count()).toBe(63);
  });
  it('upgrades an existing v1 database without losing IDs or changing attempt snapshots', async () => {
    const name = `migration-test-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(1).stores({
      words: 'id,japanese,*packIds,*tags,archived',
      packs: 'id,name',
      examples: 'id,*vocabularyIds',
      sessions: 'id,status,startedAt',
      attempts: 'id,sessionId,vocabularyId,timestamp',
      settings: 'id',
      metadata: 'key',
    });
    await old.open();
    await old.table('words').add(words[0]);
    await old.table('attempts').add(attempt(1));
    await old.table('settings').add(defaultSettings);
    old.close();
    const migrated = new KotobaDB(name);
    try {
      await migrated.open();
      expect(await migrated.words.get(words[0].id)).toEqual(words[0]);
      expect(await migrated.attempts.get('1')).toEqual(attempt(1));
      expect(migrated.verno).toBe(14);
    } finally {
      await migrated.delete();
    }
  });
});
