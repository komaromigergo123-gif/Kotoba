import { describe, expect, it } from 'vitest';
import type { Attempt, Pack, Session } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { attempt } from '../test-fixtures';
import { latestSession, sessionSummary } from './lastSession';

// v0.16.2 (issue #13): Home shows the latest session, finished or not, from saved data only.

const at = (hour: number) => new Date(2026, 11, 18, hour).toISOString();
const today = new Date(2026, 11, 18, 20);
const packs = [
  { id: 'a', name: 'Pack A' },
  { id: 'b', name: 'Pack B' },
  { id: 'c', name: 'Pack C' },
] as Pack[];

function session(id: string, overrides: Partial<Session> = {}) {
  return {
    id,
    status: 'completed',
    startedAt: at(9),
    endedAt: at(10),
    planned: 10,
    questions: [],
    config: { packIds: [], wordIds: [], unlimited: false },
    ...overrides,
  } as unknown as Session;
}
const answers = (sessionId: string, results: Attempt['result'][], hour = 10) =>
  results.map((result, i) =>
    attempt(i, {
      id: `${sessionId}-${i}`,
      sessionId,
      vocabularyId: `w${i}`,
      questionId: `q${i}`,
      phase: 'initial',
      result,
      timestamp: at(hour),
    }),
  );
const bySession = (...lists: Attempt[][]) => {
  const map = new Map<string, Attempt[]>();
  for (const a of lists.flat()) map.set(a.sessionId, [...(map.get(a.sessionId) ?? []), a]);
  return map;
};

describe('latest session on Home (v0.16.2)', () => {
  it('shows nothing for a fresh library', () => {
    expect(latestSession([], new Map())).toBeUndefined();
  });

  it('keeps showing the last finished session, leaving out empty finishes and retired ones', () => {
    const done = session('done', { endedAt: at(10) });
    const empty = session('empty', { endedAt: at(12) });
    const abandoned = session('abandoned', { status: 'abandoned', endedAt: at(13) });
    const attempts = bySession(answers('done', ['correct']), answers('abandoned', ['correct']));
    expect(latestSession([done, empty, abandoned], attempts)?.id).toBe('done');
  });

  it('gives an unfinished session priority over a later finished one', () => {
    const paused = session('paused', { status: 'active', endedAt: undefined, startedAt: at(8) });
    const later = session('later', { endedAt: at(15) });
    const attempts = bySession(
      answers('paused', ['correct'], 8),
      answers('later', ['correct'], 15),
    );
    expect(latestSession([later, paused], attempts)?.id).toBe('paused');
    // A retired guided check never counts as unfinished.
    const check = session('check', {
      status: 'active',
      guided: { packId: 'a', groupId: 'g', phase: 'check' },
    });
    expect(latestSession([later, check], attempts)?.id).toBe('later');
  });

  it('summarizes a finished multi-pack practice with words and accuracy', () => {
    const multi = session('multi', { config: { packIds: ['a', 'b'] } as Session['config'] });
    const attempts = answers('multi', ['correct', 'correct', 'incorrect', 'correct']);
    const summary = sessionSummary(multi, attempts, packs, [], today);
    expect(summary).toMatchObject({
      active: false,
      type: 'Custom practice',
      scope: 'Pack A, Pack B',
      action: 'View results',
      href: '/practice?session=multi',
    });
    expect(summary.details).toEqual([expect.stringMatching(/^Today /), '4 words', 'Accuracy 75%']);
    const three = session('three', { config: { packIds: ['a', 'b', 'c'] } as Session['config'] });
    expect(sessionSummary(three, [], packs, [], today).scope).toBe('3 packs');
    expect(sessionSummary(session('all'), [], packs, [], today).scope).toBe('All vocabulary');
  });

  it('names pack, group and difficult-word sessions and resumes the right one', () => {
    const pack = session('pack', {
      status: 'active',
      config: { packIds: ['a'], packActivity: 'preparation' } as Session['config'],
    });
    const answered = [...answers('pack', ['correct', 'incorrect'])];
    // A corrective retry is not another answered question.
    answered.push(attempt(9, { sessionId: 'pack', questionId: 'q1', phase: 'corrective' }));
    expect(sessionSummary(pack, answered, packs, [], today)).toMatchObject({
      active: true,
      type: 'Pack practice',
      scope: 'Pack A',
      details: ['2 of 10 questions answered'],
      href: '/packs/a/session?session=pack',
      action: 'Resume practice',
    });
    const journeys = [{ packId: 'a', groups: [{ id: 'g1' }, { id: 'g2' }] }] as PackLearning[];
    const group = session('group', { guided: { packId: 'a', groupId: 'g2', phase: 'practice' } });
    const finishedGroup = sessionSummary(group, answers('group', ['correct']), packs, journeys);
    expect(finishedGroup).toMatchObject({ type: 'Group 2 practice', scope: 'Pack A' });
    // Group results live on the pack's learning page, so a finished group has no results link.
    expect(finishedGroup.href).toBeUndefined();
    const resumeGroup = sessionSummary({ ...group, status: 'active' }, [], packs, journeys);
    expect(resumeGroup.href).toBe('/packs/a/learn');
    const difficult = session('isolated-1', {
      config: { packIds: [] as string[] } as Session['config'],
    });
    expect(sessionSummary(difficult, answers('isolated-1', ['incorrect']), packs)).toMatchObject({
      type: 'Difficult words',
      scope: 'All vocabulary',
      href: '/practice?session=isolated-1&from=home',
    });
  });

  it('reports an exam score and resumes an unfinished exam', () => {
    const exam = session('exam', {
      officialExam: { packId: 'a', contents: '' },
      config: { packIds: ['a'], mode: 'assessment' } as Session['config'],
      questions: [
        { id: 'q0', targets: [{ id: 'w0' }] },
        { id: 'q1', targets: [{ id: 'w1' }] },
      ],
    } as Partial<Session>);
    const summary = sessionSummary(
      exam,
      answers('exam', ['correct', 'incorrect']),
      packs,
      [],
      today,
    );
    expect(summary.type).toBe('Final exam');
    expect(summary.details).toEqual([
      expect.stringMatching(/^Today /),
      '2 words',
      'Score 50.0%',
      'Exam not passed',
    ]);
    expect(sessionSummary({ ...exam, status: 'active' }, [], packs).action).toBe('Resume exam');
  });
});
