import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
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
import { createBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';
import { finishSession, previewOfficialExam, startSession, submitAnswer } from './engine';
import {
  ExamChangedError,
  enterExamSection,
  examSectionAt,
  responseContent,
  setExamPaused,
  saveExamResponse,
  submitExam,
} from './examSession';
import { countdown, examLimit, examLimitText, remaining, timingSummary } from './examTiming';
import { draftOutcome, readExamDrafts } from './examDrafts';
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
      timing: {
        policy: 'shared-v1',
        state: 'running',
        deadline: expect.any(Number),
        limitMs: 225000,
      },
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

  it('refuses a save that replaces a response changed elsewhere, and a stale submission', async () => {
    const { s } = await begin();
    const [q, other] = s.questions;
    // Tab A saves first; tab B still edits from the empty response it read.
    const a = await saveExamResponse(s.id, {
      questionId: q.id,
      expected: null,
      response: response('from A'),
    });
    const fromA = a!.exam!.responses[q.id];
    await expect(
      saveExamResponse(s.id, { questionId: q.id, expected: null, response: response('from B') }, 1),
    ).rejects.toBeInstanceOf(ExamChangedError);
    // Nothing of the refused save was written, including its navigation.
    const kept = (await db.sessions.get(s.id))!;
    expect(kept.exam!.responses[q.id]).toMatchObject({ answer: 'from A' });
    expect(kept.index).toBe(0);
    expect(kept.revision).toBe(a!.revision);
    // A change based on the current response succeeds; other questions are independent.
    await saveExamResponse(s.id, { questionId: q.id, expected: fromA, response: response('A2') });
    await saveExamResponse(s.id, { questionId: other.id, expected: null, response: response('x') });
    // Timing alone is not a different answer; clearing and skipping name their base too.
    const retimed = { ...fromA, durationMs: 99 };
    expect(responseContent(retimed)).toBe(responseContent(fromA));
    await expect(
      saveExamResponse(s.id, { questionId: q.id, expected: fromA }),
    ).rejects.toBeInstanceOf(ExamChangedError);
    // The confirmation reviewed one revision; any later change refuses the submission.
    const reviewed = (await db.sessions.get(s.id))!.revision!;
    await saveExamResponse(s.id, { questionId: other.id, response: response('changed') });
    expect(await submitExam(s.id, undefined, reviewed)).toBe(false);
    expect((await db.sessions.get(s.id))!.status).toBe('active');
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(0);
    const current = (await db.sessions.get(s.id))!.revision!;
    expect(await submitExam(s.id, undefined, current)).toBe(true);
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(2);
  });

  it('keeps an answer an outdated client scored and still submits the rest once (D16)', async () => {
    const { s } = await begin();
    const [drafted, old, both] = s.questions;
    await saveExamResponse(s.id, { questionId: drafted.id, response: response('not it') });
    await saveExamResponse(s.id, { questionId: both.id, response: response(both.expected[0]) });
    // v0.14.3 on the same device scores two questions the answer-at-a-time way.
    const legacy = (q: (typeof s.questions)[number], answer: string) => ({
      id: `legacy-${q.id}`,
      sessionId: s.id,
      vocabularyId: q.targets[0].id,
      questionId: q.id,
      exercise: q.exercise,
      variant: q.exercise,
      skill: q.skill,
      prompt: q.prompt,
      expected: q.expected,
      answer,
      result: 'incorrect' as const,
      hint: false,
      reveal: false,
      durationMs: 1,
      timestamp: s.startedAt,
    });
    await db.attempts.bulkAdd([legacy(old, 'legacy'), legacy(both, 'legacy')]);
    expect(await submitExam(s.id)).toBe(true);
    const evidence = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(evidence.map((a) => [a.questionId, a.answer]).sort()).toEqual(
      [
        [drafted.id, 'not it'],
        [old.id, 'legacy'],
        [both.id, 'legacy'],
      ].sort(),
    );
    expect((await db.sessions.get(s.id))!.status).toBe('completed');
  });

  it('applies a device draft only while its saved response is unchanged', () => {
    const stored = { ...response('saved'), updatedAt: '2026-01-01T00:00:00.000Z' };
    const draft = (base: string, answer: string | null) => ({
      sessionId: 's',
      questionId: 'q',
      base,
      response: answer === null ? null : { kind: 'answer' as const, answer },
      durationMs: 5,
    });
    expect(draftOutcome(draft(responseContent(stored), 'typed later'), stored)).toBe('apply');
    expect(draftOutcome(draft(responseContent(stored), null), stored)).toBe('apply');
    expect(draftOutcome(draft('', 'saved'), stored)).toBe('same');
    expect(draftOutcome(draft('', 'typed later'), stored)).toBe('conflict');
    expect(draftOutcome(draft('', 'typed later'), undefined)).toBe('apply');
  });

  it('round-trips an interrupted exam with its drafts through a format-16 backup', async () => {
    const { s } = await begin();
    const [q] = s.questions;
    await saveExamResponse(s.id, { questionId: q.id, response: response('draft') }, 4);
    await enterExamSection(s.id, 1);
    await db.sessions.delete('earlier-exam'); // a placeholder without questions is not portable
    const backup = await createBackup();
    expect(backup.version).toBe(16);
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    const restored = (await db.sessions.get(s.id))!;
    expect(restored.exam?.timing).toEqual(s.exam?.timing);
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
    const untimed = { ...first, exam: { ...first.exam!, timing: undefined } };
    const mixed = packExamHistory(
      packId,
      words,
      examples,
      [later, untimed],
      new Map([
        ['first', scored('first')],
        ['later', scored('later')],
      ]),
    );
    expect(mixed.best?.session.id).toBe('later');
    expect(mixed.earlierBest?.session.id).toBe('first');
    expect(mixed.learned).toBe(true);
    // An earlier-format exam is not comparable: even a higher score stays the earlier best.
    const earlier: Session = {
      ...complete('earlier', '2025-12-01T00:00:00.000Z'),
      exam: undefined,
    };
    const both = packExamHistory(
      packId,
      words,
      examples,
      [later, first, earlier],
      new Map([
        ['first', [{ ...scored('first')[0], result: 'incorrect' as const }]],
        ['later', scored('later')],
        ['earlier', scored('earlier')],
      ]),
    );
    expect(both.best?.session.id).toBe('later');
    expect(both.earlierBest?.session.id).toBe('earlier');
  });
});

describe('official exam wall clock', () => {
  let now: number;
  beforeEach(() => {
    now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it('uses the exact section counts and rounds only the remaining display upward', () => {
    expect(
      examLimit([
        { exercise: 'ja-en-type', count: 3 },
        { exercise: 'reading', count: 1 },
        { exercise: 'sentence-completion', count: 2 },
      ]),
    ).toBe(105000);
    const balanced = examLimit([
      { exercise: 'ja-en-type', count: 19 },
      { exercise: 'reading', count: 19 },
      { exercise: 'word-building', count: 19 },
      { exercise: 'sentence-completion', count: 19 },
    ]);
    expect(countdown(balanced)).toBe('23:45');
    expect(countdown(3600001)).toBe('01:00:01');
    expect(countdown(1)).toBe('00:01');
    expect(countdown(0)).toBe('00:00');
  });
  it('a pause written late keeps the time from when the learner left (24A)', async () => {
    const { s } = await begin();
    const t = s.exam!.timing!;
    if (t.state !== 'running') throw Error('Missing deadline');
    // The page was frozen in the background until after the deadline had passed.
    now = t.deadline + 3600000;
    expect(await setExamPaused(s.id, s.revision ?? 0, true, t.deadline - 5000)).toBe(true);
    const paused = (await db.sessions.get(s.id))!;
    expect(paused.exam!.timing).toMatchObject({ state: 'paused', remainingMs: 5000 });
    // An expiry that raced it changes nothing, and Resume continues with the same remainder.
    expect(await submitExam(s.id, undefined, undefined, t.deadline)).toBe(false);
    expect(await setExamPaused(s.id, paused.revision!, false)).toBe(true);
    expect(remaining((await db.sessions.get(s.id))!.exam!.timing!)).toBe(5000);
  });

  it('keeps elapsed time and position on paused restore and refuses stale pause and resume', async () => {
    const { s } = await begin();
    const [q] = s.questions;
    now += 12345;
    const saved = await saveExamResponse(s.id, { questionId: q.id, response: response('test') }, 2);
    expect(await setExamPaused(s.id, 0, true)).toBe(false);
    expect(await setExamPaused(s.id, saved!.revision!, true)).toBe(true);
    await db.sessions.delete('earlier-exam');
    const backup = await createBackup();
    await expect(restoreBackup({ ...backup, version: 15 })).rejects.toThrow('format 16');
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    now += 86400000;
    const paused = (await db.sessions.get(s.id))!;
    expect(paused.index).toBe(2);
    expect(remaining(paused.exam!.timing!)).toBe(212655);
    await expect(saveExamResponse(s.id, { questionId: q.id })).rejects.toThrow(ExamChangedError);
    expect(await setExamPaused(s.id, paused.revision!, false)).toBe(true);
    expect(await setExamPaused(s.id, paused.revision!, false)).toBe(false);
    expect(await submitExam(s.id, undefined, undefined, now - 1)).toBe(false);
    now += 1000;
    await submitExam(s.id);
    const done = (await db.sessions.get(s.id))!;
    expect(done.exam?.responses[q.id].answer).toBe('test');
    expect(done.exam?.timing).toMatchObject({ elapsedMs: 13345, expired: false });
  });
  it('rejects late answers and grades a complete last-millisecond answer once even if two tabs submit', async () => {
    const { s } = await begin();
    const [last, ...others] = s.questions;
    for (const q of others)
      await saveExamResponse(s.id, { questionId: q.id, response: response(q.expected[0]) });
    const deadline = now + 225000;
    now = deadline;
    const change = { questionId: last.id, response: response(last.expected[0]), deadline };
    await expect(saveExamResponse(s.id, { ...change, enteredAt: deadline })).rejects.toThrow(
      ExamChangedError,
    );
    expect(await setExamPaused(s.id, others.length, true)).toBe(false);
    const wins = await Promise.all([
      submitExam(s.id, { ...change, enteredAt: deadline - 1 }, undefined, deadline),
      submitExam(s.id),
      submitExam(s.id, undefined, undefined, deadline),
    ]);
    expect(wins.filter(Boolean)).toHaveLength(1);
    const done = (await db.sessions.get(s.id))!;
    const attempts = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(attempts).toHaveLength(12);
    expect(examResult(done, attempts)).toMatchObject({ complete: true, correct: 12 });
    expect(timingSummary(done.exam?.timing)).toBe(
      'Time expired · Time taken: 3 min 45 s / 3 min 45 s',
    );
  });
  it('rolls back failed automatic scoring and recovers another tab’s eligible journal after restart', async () => {
    const { s } = await begin();
    const [q, late] = s.questions;
    const deadline = now + 225000;
    const entries = Object.fromEntries(
      [q, late].map((question, i) => [
        'kotoba-exam-draft:' + s.id + ':tab' + i,
        JSON.stringify({
          sessionId: s.id,
          questionId: question.id,
          base: '',
          response: response(question.expected[0]),
          durationMs: 1,
          at: deadline - 1 + i,
          deadline,
        }),
      ]),
    );
    vi.stubGlobal('localStorage', { ...entries, getItem: (key: string) => entries[key] });
    now = deadline + 3600000;
    vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(new Error('storage full'));
    await expect(submitExam(s.id, undefined, undefined, deadline)).rejects.toThrow('storage full');
    expect((await db.sessions.get(s.id))?.status).toBe('active');
    expect(await db.attempts.count()).toBe(0);
    await submitExam(s.id, undefined, undefined, deadline);
    const done = (await db.sessions.get(s.id))!;
    expect(Object.keys(done.exam!.responses)).toEqual([q.id]);
    expect(examResult(done, await db.attempts.toArray())).toMatchObject({
      complete: false,
      unanswered: 11,
    });
  });
  it('applies the newest of two conflicting tab journals at expiry and keeps the other for the report', async () => {
    const { s } = await begin();
    const [q] = s.questions;
    const deadline = now + 225000;
    const draft = (answer: string, at: number) =>
      JSON.stringify({
        sessionId: s.id,
        questionId: q.id,
        base: '',
        response: response(answer),
        durationMs: 1,
        at,
        enteredAt: at,
        deadline,
      });
    const entries: Record<string, string> = {
      ['kotoba-exam-draft:' + s.id + ':older']: draft('older', deadline - 500),
      ['kotoba-exam-draft:' + s.id + ':newer']: draft(q.expected[0], deadline - 1),
    };
    vi.stubGlobal('localStorage', { ...entries, getItem: (key: string) => entries[key] });
    now = deadline;
    expect(await submitExam(s.id, undefined, undefined, deadline)).toBe(true);
    const done = (await db.sessions.get(s.id))!;
    expect(done.exam!.responses[q.id].answer).toBe(q.expected[0]);
    const unscored = readExamDrafts(s.id).filter(
      (d) => draftOutcome(d, done.exam!.responses[d.questionId]) !== 'same',
    );
    expect(unscored.map((d) => d.response?.answer)).toEqual(['older']);
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(1);
  });
  // A65: an interrupted exam submitted outside its screen (the pack card uses finishSession)
  // recovers this device's eligible journals under the same rules as saving and expiry.
  const journal = (
    sessionId: string,
    tab: string,
    draft: {
      questionId: string;
      answer: string;
      base?: string;
      enteredAt: number;
      deadline?: number;
    },
  ) => [
    `kotoba-exam-draft:${sessionId}:${tab}`,
    JSON.stringify({
      sessionId,
      questionId: draft.questionId,
      base: draft.base ?? '',
      response: response(draft.answer),
      durationMs: 1,
      at: draft.enteredAt,
      enteredAt: draft.enteredAt,
      deadline: draft.deadline,
      tab,
    }),
  ];
  const stubJournals = (entries: Record<string, string>) =>
    vi.stubGlobal('localStorage', { ...entries, getItem: (key: string) => entries[key] ?? null });
  it('finishSession applies eligible journals of a running timed exam once and leaves the rest (A65)', async () => {
    const { s } = await begin();
    const deadline = (s.exam!.timing as { deadline: number }).deadline;
    const [fresh, late, earlier, conflicting] = s.questions;
    await saveExamResponse(s.id, {
      questionId: conflicting.id,
      response: response('saved elsewhere'),
    });
    stubJournals(
      Object.fromEntries([
        journal(s.id, 'a', {
          questionId: fresh.id,
          answer: fresh.expected[0],
          enteredAt: now + 1,
          deadline,
        }),
        journal(s.id, 'b', {
          questionId: late.id,
          answer: 'too late',
          enteredAt: deadline,
          deadline,
        }),
        journal(s.id, 'c', {
          questionId: earlier.id,
          answer: 'other clock',
          enteredAt: now + 2,
          deadline: deadline - 1000,
        }),
        journal(s.id, 'd', {
          questionId: conflicting.id,
          answer: 'stale',
          enteredAt: now + 3,
          deadline,
        }),
      ]),
    );
    now += 1000;
    await finishSession(s.id);
    const done = (await db.sessions.get(s.id))!;
    expect(done.status).toBe('completed');
    expect(done.exam!.timing).toMatchObject({ state: 'finished', expired: false });
    expect(
      Object.fromEntries(Object.entries(done.exam!.responses).map(([id, r]) => [id, r.answer])),
    ).toEqual({ [fresh.id]: fresh.expected[0], [conflicting.id]: 'saved elsewhere' });
    const attempts = await db.attempts.where('sessionId').equals(s.id).toArray();
    expect(attempts.map((a) => a.answer).sort()).toEqual(
      [fresh.expected[0], 'saved elsewhere'].sort(),
    );
    // A second submission (another tab or click) changes nothing; the journals stay on the
    // device, where the results report those that were not scored.
    await finishSession(s.id);
    await submitExam(s.id);
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(2);
    expect(readExamDrafts(s.id)).toHaveLength(4);
  });
  it('finishSession keeps journals recoverable when submission fails, and applies none to a paused exam', async () => {
    const { s } = await begin();
    const deadline = (s.exam!.timing as { deadline: number }).deadline;
    const [q] = s.questions;
    stubJournals(
      Object.fromEntries([
        journal(s.id, 'a', {
          questionId: q.id,
          answer: q.expected[0],
          enteredAt: now + 1,
          deadline,
        }),
      ]),
    );
    vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(new Error('storage full'));
    await expect(finishSession(s.id)).rejects.toThrow('storage full');
    expect((await db.sessions.get(s.id))?.status).toBe('active');
    expect(await db.attempts.count()).toBe(0);
    expect(readExamDrafts(s.id)).toHaveLength(1);
    await finishSession(s.id);
    expect((await db.attempts.toArray()).map((a) => a.answer)).toEqual([q.expected[0]]);

    // A journal written under a clock that has since been paused belongs to an earlier running
    // period: saving it would be refused, so finishing a paused exam leaves it out.
    const { s: retake } = await begin();
    const retakeDeadline = (retake.exam!.timing as { deadline: number }).deadline;
    expect(await setExamPaused(retake.id, retake.revision ?? 0, true)).toBe(true);
    stubJournals(
      Object.fromEntries([
        journal(retake.id, 'a', {
          questionId: retake.questions[0].id,
          answer: 'before the pause',
          enteredAt: now + 1,
          deadline: retakeDeadline,
        }),
      ]),
    );
    await finishSession(retake.id);
    const paused = (await db.sessions.get(retake.id))!;
    expect(paused.status).toBe('completed');
    expect(paused.exam!.responses).toEqual({});
  });
  it('finishSession applies a journal to a legacy untimed exam', async () => {
    const { s } = await begin();
    await db.sessions.delete('earlier-exam');
    const backup = await createBackup();
    delete backup.sessions[0].exam!.timing;
    await restoreBackup({ ...backup, version: 15 });
    const [q, conflicting] = s.questions;
    await saveExamResponse(s.id, { questionId: conflicting.id, response: response('kept') });
    stubJournals(
      Object.fromEntries([
        journal(s.id, 'a', { questionId: q.id, answer: q.expected[0], enteredAt: now + 86400000 }),
        journal(s.id, 'b', { questionId: conflicting.id, answer: 'stale', enteredAt: now + 1 }),
      ]),
    );
    now += 86400000 * 2;
    await finishSession(s.id);
    const done = (await db.sessions.get(s.id))!;
    expect(done.exam!.timing).toBeUndefined();
    expect(done.exam!.responses[q.id].answer).toBe(q.expected[0]);
    expect(done.exam!.responses[conflicting.id].answer).toBe('kept');
    expect(await db.attempts.where('sessionId').equals(s.id).count()).toBe(2);
  });
  it('leaves a format-15 interrupted exam untimed through restore and completion', async () => {
    const { s } = await begin();
    await db.sessions.delete('earlier-exam');
    const backup = await createBackup();
    delete backup.sessions[0].exam!.timing;
    await restoreBackup({ ...backup, version: 15 });
    now += 86400000;
    await saveExamResponse(s.id, {
      questionId: s.questions[0].id,
      response: response('still allowed'),
    });
    await submitExam(s.id);
    const done = (await db.sessions.get(s.id))!;
    expect(done.exam!.timing).toBeUndefined();
    expect(timingSummary(done.exam!.timing)).toBe('Untimed');
    // PA-18: limits read in words.
    expect(examLimitText(180_000)).toBe('3 min');
    expect(examLimitText(3_900_000)).toBe('1 h 5 min');
    expect(examLimitText(150_000)).toBe('2 min 30 s');
    expect(await db.attempts.count()).toBe(1);
  });
});
