import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from '../db/database';
import {
  defaultConfig,
  exampleSchema,
  wordSchema,
  type Example,
  type Word,
} from '../domain/models';
import { previewPool, sentencePreviews, wordPreviews } from '../components/previews';
import { packPreparation } from '../progression/policy';
import { preparationSkills, packExerciseEligibility } from '../progression/skills';
import { advance, generateQuestions, startSession, submitAnswer } from './engine';
import { refreshFutureQuestions } from './editing';
import { registry, seeded } from './exercises';
import { automaticCandidates, hasSentenceChoices, wrongChoices } from './sentenceChoices';

const t = '2026-01-01T00:00:00.000Z';
const word = (id: string, japanese: string, reading: string, meanings: string[], extra = {}) =>
  wordSchema.parse({ id, japanese, reading, meanings, createdAt: t, updatedAt: t, ...extra });
const sentence = (
  id: string,
  target: string,
  before: string,
  blank: string,
  after: string,
  translation: string,
  extra: Partial<Example> = {},
  accepted = [blank],
) =>
  exampleSchema.parse({
    id,
    japanese: before + blank + after,
    translation,
    vocabularyIds: [target],
    targetVocabularyId: target,
    targetSurface: blank,
    segments: [
      { text: before, blank: false, acceptedAnswers: [] },
      { text: blank, blank: true, acceptedAnswers: accepted },
      { text: after, blank: false, acceptedAnswers: [] },
    ].filter((s) => s.text),
    ...extra,
  });

const shibaraku = word('shibaraku', '暫く', 'しばらく', ['for a while'], {
  acceptedJapanese: ['しばらく'],
});
const wait = sentence(
  'wait',
  'shibaraku',
  'ここで',
  'しばらく',
  '待っていてくれ。',
  'Wait here for a while.',
);
const sukuu = word('sukuu', '救う', 'すくう', ['to save', 'to rescue']);
const saved = sentence('saved', 'sukuu', '彼は村を', '救った', '。', 'He saved the village.');
const others = [
  word('book', '本', 'ほん', ['book']),
  word('water', '水', 'みず', ['water']),
  word('eat', '食べる', 'たべる', ['to eat']),
  word('buy', '買う', 'かう', ['to buy']),
  word('hero', '勇者', 'ゆうしゃ', ['hero']),
];
const labels = (w: Word, e: Example, pool: Word[], seed = 1, context: Example[] = []) =>
  wrongChoices(w, e, pool, seeded(seed), pool, context).map((c) => c.label);

describe('automatic sentence choices (issue #23, 5)', () => {
  it('needs no authored wrong choices: しばらく and a plain library give three', () => {
    const pool = [shibaraku, ...others];
    expect(hasSentenceChoices(shibaraku, wait, pool)).toBe(true);
    expect(registry['sentence-choice'].eligible(shibaraku, pool, [wait])).toBe(true);
    const q = registry['sentence-choice'].generate(shibaraku, pool, seeded(4), defaultConfig, 1, [
      wait,
    ]);
    expect(q.choices).toHaveLength(4);
    expect(q.choices.filter((c) => registry['sentence-choice'].evaluate(q, c.id))).toEqual([
      { id: 'shibaraku', label: 'しばらく' },
    ]);
  });

  it('never offers a possible answer: synonyms, homophones, spellings, translation words', () => {
    const unsafe = [
      word('synonym', '少しの間', 'すこしのあいだ', ['for a while']),
      word('related', '一時', 'いちじ', ['a short while']),
      word('accepted', '当分', 'とうぶん', ['for now'], {
        meaningDetails: [{ id: 'word-answers', meaning: 'x', acceptedAnswers: ['for a while'] }],
      }),
      word('kana', 'シバラク', 'シバラク', ['name of a play']),
      word('homophone', '芝楽', 'しばらく', ['a name']),
      word('in-translation', '待機', 'たいき', ['wait']),
      word('in-sentence', '待', 'たい', ['party']),
      word('archived', '猫', 'ねこ', ['cat'], { archived: true }),
      // Written like “芝”, whose other entry means the tested word's meaning.
      word('homograph-a', '芝', 'しば', ['lawn']),
      word('homograph-b', '芝', 'し', ['for a while']),
    ];
    for (const other of unsafe.slice(0, 8))
      expect([other.id, hasSentenceChoices(shibaraku, wait, [shibaraku, other])]).toEqual([
        other.id,
        false,
      ]);
    expect(automaticCandidates(shibaraku, wait, [shibaraku, ...unsafe])).toEqual([]);
    expect(registry['sentence-choice'].eligible(shibaraku, [shibaraku, ...unsafe], [wait])).toBe(
      false,
    );
    // A linked word of the same sentence is part of it, never a wrong answer.
    expect(
      hasSentenceChoices(shibaraku, { ...wait, vocabularyIds: ['shibaraku', 'book'] }, [
        shibaraku,
        others[0],
      ]),
    ).toBe(false);
  });

  it('keeps small pools and refuses manually accepted answers', () => {
    expect(labels(shibaraku, wait, [shibaraku, others[0]])).toEqual(['本']);
    const accepting = sentence('w2', 'shibaraku', 'ここで', 'しばらく', '待て。', 'Wait.', {}, [
      'しばらく',
      '本',
    ]);
    expect(hasSentenceChoices(shibaraku, accepting, [shibaraku, others[0]])).toBe(false);
    // Words that read alike are one choice, not two.
    const alike = [word('h1', '橋', 'はし', ['bridge']), word('h2', '箸', 'はし', ['chopsticks'])];
    expect(labels(shibaraku, wait, [shibaraku, ...alike])).toHaveLength(1);
  });

  it('prefers inflected forms other sentences contain and never makes one up', () => {
    const pool = [sukuu, ...others];
    const plain = labels(sukuu, saved, pool);
    // Without evidence only dictionary forms, verbs first; never 買った or 食べた.
    expect(plain.slice(0, 2).sort()).toEqual(['買う', '食べる'].sort());
    expect(plain.every((label) => pool.some((w) => w.japanese === label))).toBe(true);
    const context = [
      saved,
      sentence('bought', 'buy', '本を', '買った', '。', 'I bought a book.'),
      sentence('ate', 'eat', '魚を', '食べた', '。', 'I ate fish.'),
      sentence('eats', 'eat', '魚を', '食べます', '。', 'I eat fish.'),
    ];
    expect(labels(sukuu, saved, pool, 1, context).slice(0, 2)).toEqual(['買った', '食べた']);
    // The tested word's own reading or dictionary form is never a wrong choice.
    for (let seed = 0; seed < 30; seed++)
      for (const label of labels(sukuu, saved, pool, seed, context))
        expect(['救う', 'すくう', 'すくった']).not.toContain(label);
  });

  it('rotates between draws and stays fixed for one draw, whatever else changes', () => {
    const pool = [
      shibaraku,
      ...others,
      ...['犬:dog', '猫:cat', '山:mountain', '川:river', '空:sky'].map((item, i) => {
        const [japanese, meaning] = item.split(':');
        return word(`n${i}`, japanese, `よみ${'あいうえお'[i]}`, [meaning]);
      }),
    ];
    const draws = Array.from({ length: 12 }, (_, seed) =>
      labels(shibaraku, wait, pool, seed).join(),
    );
    expect(new Set(draws).size).toBeGreaterThan(3);
    const kept = labels(shibaraku, wait, pool, 3);
    const unrelated = pool.find((w) => w.id !== 'shibaraku' && !kept.includes(w.japanese))!;
    expect(
      labels(
        shibaraku,
        wait,
        pool.filter((w) => w !== unrelated),
        3,
      ),
    ).toEqual(kept);
    expect(labels(shibaraku, { ...wait, explanation: 'edited' }, [...pool].reverse(), 3)).toEqual(
      kept,
    );
  });

  it('manual choices override, keep short lists and never show an equivalent as wrong', () => {
    const pool = [shibaraku, ...others];
    const own = { ...wait, distractors: ['すぐ', '暫く', 'シバラク'] } as Example;
    expect(labels(shibaraku, own, pool)).toEqual(['すぐ']);
    const none = { ...wait, distractors: ['暫く'] } as Example;
    expect(hasSentenceChoices(shibaraku, none, pool)).toBe(false);
    expect(hasSentenceChoices(shibaraku, { ...wait, distractors: [] }, pool)).toBe(true);
  });
});

describe('previews use the same policy', () => {
  it('shows a real question without wrong choices, stable while other fields change', () => {
    const library = [shibaraku, ...others];
    const choices = (draft: Example) =>
      sentencePreviews(shibaraku, library, draft, false, [draft])[2].question?.choices;
    expect(choices(wait)).toHaveLength(4);
    expect(choices({ ...wait, explanation: 'note' })).toEqual(choices(wait));
    expect(
      choices({ ...wait, distractors: ['すぐ'] })
        ?.map((c) => c.label)
        .sort(),
    ).toEqual(['すぐ', 'しばらく'].sort());
    const inWord = wordPreviews(shibaraku, library, [wait]).find(
      (e) => e.id === 'sentence-choice',
    )!;
    expect(inWord.needs).toBeUndefined();
    expect(inWord.question!.choices).toEqual(choices(wait));
    expect(previewPool(shibaraku, library)).toHaveLength(6);
    // Only a library without a clearly different word asks for the learner's own choice.
    expect(sentencePreviews(shibaraku, [shibaraku], wait)[2].needs).toBe('choices');
  });
});

describe('progression', () => {
  const pool = [shibaraku, ...others].map((w) => ({ ...w, packIds: ['p'] }));
  const target = pool[0];
  const answered = (exercise: string, i: number) =>
    ({
      id: `a${i}`,
      sessionId: `s${i}`,
      vocabularyId: target.id,
      questionId: `q${i}`,
      exercise,
      variant: exercise,
      skill: registry[exercise as 'reading'].skill,
      prompt: '',
      expected: [],
      answer: '',
      result: exercise === 'mental' ? 'self-assessed' : 'correct',
      ...(exercise === 'mental' ? { assessment: 'knew', readingAssisted: false } : {}),
      hint: false,
      reveal: false,
      durationMs: 1,
      timestamp: new Date(Date.parse(t) + i).toISOString(),
      progressionPolicy: 'skills-v1',
      phase: 'initial',
    }) as never;

  it('an automatic choice never lowers or requires earned preparation, and can add to it', () => {
    const eligible = packExerciseEligibility(pool);
    const before = preparationSkills(target, [], [wait], eligible);
    expect(before.remaining).not.toContain('sentence-choice');
    expect(before.optional).toEqual(['sentence-choice']);
    const all = before.remaining.map(answered);
    const ready = packPreparation([target, ...pool.slice(1)], all, [wait]).entries[0];
    expect([ready.percent, ready.remaining]).toEqual([100, []]);
    const some = preparationSkills(target, all.slice(0, 2), [wait], eligible);
    const more = preparationSkills(
      target,
      [...all.slice(0, 2), answered('sentence-choice', 99)],
      [wait],
      eligible,
    );
    expect(more.percent).toBeGreaterThan(some.percent);
    expect(more.optional).toEqual([]);
    // A sentence with its own choices keeps requiring them, as before v0.17.1.
    const authored = { ...wait, distractors: ['すぐ'] } as Example;
    expect(preparationSkills(target, all, [authored], eligible).remaining).toEqual([
      'sentence-choice',
    ]);
  });
});

describe('sessions', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.words.bulkPut([shibaraku, ...others]);
    await db.examples.put(wait);
    await db.settings.put({ id: 'user', config: defaultConfig } as never);
  });
  afterEach(() => db.close());
  const only = {
    ...defaultConfig,
    adaptive: false,
    exercises: ['sentence-choice' as const],
    count: 1,
  };

  it('asks it in practice, saves the choices and keeps them through unrelated edits', async () => {
    const session = await startSession(only);
    const [question] = session.questions;
    expect(question.exercise).toBe('sentence-choice');
    expect(question.choices).toHaveLength(4);
    await db.words.put({ ...others[0], notes: 'edited' });
    await db.words.put(word('new', '海', 'うみ', ['sea']));
    await refreshFutureQuestions();
    expect((await db.sessions.get(session.id))!.questions[0]).toEqual(question);
    // An option edited into a synonym is replaced in place; the others stay.
    const wrong = question.choices.findIndex((c) => c.id !== 'shibaraku');
    const id = question.choices[wrong].id.replace('word:', '');
    await db.words.put({ ...(await db.words.get(id))!, meanings: ['for a while'] });
    await refreshFutureQuestions();
    const next = (await db.sessions.get(session.id))!.questions[0].choices;
    expect(next).toHaveLength(4);
    next.forEach((choice, i) =>
      i === wrong
        ? expect(choice).not.toEqual(question.choices[i])
        : expect(choice).toEqual(question.choices[i]),
    );
    await submitAnswer(session.id, 'shibaraku', 'shibaraku', { hint: false, durationMs: 1 });
    const answered = await db.sessions.get(session.id);
    await db.words.put({ ...others[1], meanings: ['for a while'] });
    await refreshFutureQuestions();
    expect((await db.sessions.get(session.id))!.questions[0]).toEqual(answered!.questions[0]);
    await advance(session.id);
  });

  it('keeps wrong choices inside the selected pack and out of future groups', () => {
    const words = [shibaraku, ...others];
    const scope = [shibaraku, others[0], others[1]];
    for (let seed = 0; seed < 10; seed++) {
      const [q] = generateQuestions([shibaraku], only, seed, undefined, {
        examples: [wait],
        matchingScope: scope,
        answerWords: words,
      });
      expect(q.choices.map((c) => c.label).sort()).toEqual(['しばらく', '本', '水'].sort());
    }
  });
});
