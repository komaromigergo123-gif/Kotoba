import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  type Example,
  type Session,
  type Word,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { packLearningSchema } from '../guided/models';
import { examResult, finalExamConfig, packContents } from '../progression/policy';
import { createBackup, restoreBackup } from '../backup/snapshot';
import { finishSession, previewOfficialExam, startSession, submitAnswer } from './engine';
import { enterExamSection, examSectionAt, saveExamResponse, submitExam } from './examSession';
import { answerRows, examBreakdown, mistakeRows } from './ExamAnswers';
import { packExamHistory } from '../progression/examHistory';

// D14/D15: sectioned official exams keep editable draft responses and score them once.
const packId = 'sectioned-exam-pack';
const words = Array.from({ length: 12 }, (_, index): Word => ({
  ...starterWords()[0],
  id: `exam-word-${index}`,
  japanese: String.fromCodePoint(0x4e00 + index),
  reading: `よみ${index}`,
  meanings: [`meaning ${index}`],
  packIds: [packId],
  familiarity: 'familiar',
}));
const examples = words.map((word): Example => ({
  id: `exam-example-${word.id}`,
  japanese: `${word.japanese}です。`,
  translation: `This is ${word.meanings[0]}.`,
  vocabularyIds: [word.id],
  targetVocabularyId: word.id,
  targetSurface: word.japanese,
  contextMeanings: word.meanings,
  segments: [
    { text: word.japanese, blank: true, acceptedAnswers: [word.japanese] },
    { text: 'です。', blank: false, acceptedAnswers: [] },
  ],
}));
const contents = () => packContents(words, examples);

async function begin() {
  const plan = await previewOfficialExam(defaultConfig, packId, words, contents());
  const s = await startSession(
    finalExamConfig(defaultConfig, packId, words),
    false,
    { packId, contents: contents() },
    plan,
  );
  return { plan, s };
}
const response = (answer: string, kind: 'answer' | 'skip' = 'answer') => ({
  kind,
  answer,
  durationMs: 10,
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
  await db.words.bulkAdd(words);
  await db.examples.bulkAdd(examples);
  await db.packs.put({ id: packId, name: 'Exam pack', description: '', starter: false });
  await db.packLearning.put(
    packLearningSchema.parse({
      version: 1,
      packId,
      preferences: {},
      groups: [
        {
          id: 'group-0',
          wordIds: words.map((word) => word.id),
          introduced: Object.fromEntries(words.map((word) => [word.id, { source: 'discovered' }])),
          phase: 'complete',
          sessionIds: [],
          nextGroupUnlocked: true,
        },
      ],
    }),
  );
  // Access earned by an earlier exam over the same vocabulary unlocks a retake.
  const earned: Session = {
    id: 'earlier-exam',
    seed: 1,
    status: 'completed',
    index: 0,
    resolved: [],
    config: finalExamConfig(defaultConfig, packId, words),
    officialExam: { packId, contents: contents() },
    startedAt: words[0].createdAt,
    endedAt: words[0].createdAt,
    hintedQuestionIds: [],
    questions: [],
    planned: 0,
  };
  await db.sessions.add(earned);
});

describe('sectioned official exams', () => {
  it('begins exactly the previewed plan and refuses a plan that no longer matches', async () => {
    const { plan, s } = await begin();
    expect(s.exam).toEqual({
      policy: 'sections-v1',
      sections: plan.sections,
      responses: {},
      entered: [],
    });
    expect(plan.sections.map((section) => section.count)).toEqual([3, 3, 3, 3]);
    expect(s.questions).toHaveLength(12);
    await db.sessions.delete(s.id);
    await expect(
      startSession(
        finalExamConfig(defaultConfig, packId, words),
        false,
        { packId, contents: contents() },
        { ...plan, sections: [{ exercise: 'ja-en-type', count: 12 }] },
      ),
    ).rejects.toThrow('The exam plan changed');
  });

  it('keeps editable drafts out of every learning measure until submission', async () => {
    const { s } = await begin();
    const [first, second] = s.questions;
    await saveExamResponse(s.id, { questionId: first.id, response: response('wrong') }, 1);
    await saveExamResponse(s.id, { questionId: second.id, response: response('', 'skip') }, 0);
    // Editing replaces the draft; clearing it leaves the question unanswered.
    await saveExamResponse(s.id, { questionId: first.id, response: response(first.expected[0]) });
    await saveExamResponse(s.id, { questionId: second.id }, 2);
    await enterExamSection(s.id, 0);
    await enterExamSection(s.id, 0);
    const saved = (await db.sessions.get(s.id))!;
    expect(saved.index).toBe(2);
    expect(saved.exam?.entered).toEqual([0]);
    expect(Object.keys(saved.exam!.responses)).toEqual([first.id]);
    expect(saved.exam!.responses[first.id]).toMatchObject({ answer: first.expected[0] });
    expect(examSectionAt(saved as never, 2)).toMatchObject({ section: 0, start: 0 });
    expect(examSectionAt(saved as never, 3)).toMatchObject({ section: 1, start: 3 });
    expect(await db.attempts.count()).toBe(0);
    // The answer-at-a-time path does not apply to a sectioned exam.
    expect(
      await submitAnswer(s.id, first.targets[0].id, first.expected[0], {
        hint: false,
        durationMs: 1,
      }),
    ).toBeUndefined();
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(0);
  });

  it('scores every final response once, atomically, from any finishing path', async () => {
    const { s } = await begin();
    const [right, wrong, skipped] = s.questions;
    await saveExamResponse(s.id, { questionId: right.id, response: response(right.expected[0]) });
    await saveExamResponse(s.id, { questionId: wrong.id, response: response('not it') });
    const results = await Promise.all([
      submitExam(s.id, { questionId: skipped.id, response: response('', 'skip') }),
      submitExam(s.id),
      finishSession(s.id),
    ]);
    expect(results.filter((done) => done === true)).toHaveLength(1);
    const done = (await db.sessions.get(s.id))!;
    const evidence = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(done.status).toBe('completed');
    expect(evidence.map((a) => [a.questionId, a.result]).sort()).toEqual(
      [
        [right.id, 'correct'],
        [wrong.id, 'incorrect'],
        [skipped.id, 'skipped'],
      ].sort(),
    );
    expect(evidence.every((a) => a.phase === 'initial' && !a.hint && !a.reveal)).toBe(true);
    expect(examResult(done, evidence)).toMatchObject({
      correct: 1,
      incorrect: 1,
      skipped: 1,
      unanswered: 9,
      complete: false,
    });
    // Late edits, a stale revision and a repeated submission change nothing.
    expect(await submitExam(s.id)).toBe(false);
    expect(await saveExamResponse(s.id, { questionId: right.id })).toBeUndefined();
    await finishSession(s.id);
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(3);
  });

  it('finishSession scores saved drafts, and a stale revision cannot submit', async () => {
    const { s } = await begin();
    const [q] = s.questions;
    await saveExamResponse(s.id, { questionId: q.id, response: response(q.expected[0]) });
    expect(await submitExam(s.id, undefined, 0)).toBe(false);
    await finishSession(s.id);
    expect(await db.attempts.where('sessionId').equals(s.id).toArray()).toMatchObject([
      { questionId: q.id, result: 'correct' },
    ]);
  });

  it('round-trips an interrupted exam with its drafts through a format-15 backup', async () => {
    const { s } = await begin();
    const [q] = s.questions;
    await saveExamResponse(s.id, { questionId: q.id, response: response('draft') }, 4);
    await enterExamSection(s.id, 1);
    await db.sessions.delete('earlier-exam'); // a placeholder without questions is not portable
    const backup = await createBackup();
    expect(backup.version).toBe(15);
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    const restored = (await db.sessions.get(s.id))!;
    expect(restored.exam).toEqual((await db.sessions.get(s.id))!.exam);
    expect(restored.exam?.responses[q.id]).toMatchObject({ answer: 'draft' });
    expect(restored.exam?.entered).toEqual([1]);
    expect(restored.index).toBe(4);
    // A malformed exam state is refused rather than restored.
    const broken = JSON.parse(JSON.stringify(backup));
    const exam = broken.sessions.find((x: Session) => x.id === s.id).exam;
    exam.responses['not-a-question'] = exam.responses[q.id];
    await expect(restoreBackup(broken)).rejects.toThrow();
    // A submitted exam and its attempts round-trip as well.
    await submitExam(s.id);
    const submitted = await createBackup();
    await restoreBackup(JSON.parse(JSON.stringify(submitted)));
    expect((await db.sessions.get(s.id))?.status).toBe('completed');
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(1);
  });

  it('reports results by section and keeps the earliest equal score as the personal best', async () => {
    const { s } = await begin();
    const [right, wrong] = s.questions;
    await saveExamResponse(s.id, { questionId: right.id, response: response(right.expected[0]) });
    await saveExamResponse(s.id, { questionId: wrong.id, response: response('not it') });
    await submitExam(s.id);
    const done = (await db.sessions.get(s.id))!;
    const evidence = await db.attempts.where('sessionId').equals(s.id).toArray();
    const sections = examBreakdown(done, evidence);
    expect(sections.map((row) => row.total)).toEqual(done.exam!.sections.map((x) => x.count));
    expect(sections.reduce((sum, row) => sum + row.correct, 0)).toBe(1);
    expect(sections.reduce((sum, row) => sum + row.unanswered, 0)).toBe(10);
    const rows = answerRows(done, evidence);
    expect(rows).toHaveLength(12);
    expect(mistakeRows(rows).map(({ question }) => question.id)).toEqual([wrong.id]);
    // Two complete exams with equal scores: the earlier one holds the personal best.
    const complete = (id: string, endedAt: string): Session => ({
      ...done,
      id,
      endedAt,
      questions: [right],
      exam: { ...done.exam!, sections: [{ exercise: right.exercise, count: 1 }] },
    });
    const first = complete('first', '2026-01-01T00:00:00.000Z');
    const later = complete('later', '2026-02-01T00:00:00.000Z');
    const scored = (id: string) => [
      { ...evidence.find((a) => a.questionId === right.id)!, sessionId: id },
    ];
    const history = packExamHistory(
      packId,
      words,
      examples,
      [later, first],
      new Map([
        ['first', scored('first')],
        ['later', scored('later')],
      ]),
    );
    expect(history.history.map((entry) => entry.session.id)).toEqual(['later', 'first']);
    expect(history.best?.session.id).toBe('first');
  });
});
