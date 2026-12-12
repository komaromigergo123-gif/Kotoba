import { describe, expect, it } from 'vitest';
import type { Attempt, Session } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { completedSessions, sessionsCompletedOn } from './completedSessions';
import { localDay, type StudyTime } from './ledger';
import { attempt } from '../test-fixtures';

const noon = (day: string) => new Date(`${day}T12:00:00`).toISOString();
const today = '2026-12-12';
const yesterday = '2026-12-11';

function session(id: string, overrides: Partial<Session> = {}) {
  return {
    id,
    status: 'completed',
    startedAt: noon(today),
    endedAt: noon(today),
    config: { packIds: [] },
    ...overrides,
  } as unknown as Session;
}
const answered = (...ids: string[]) =>
  new Map<string, Attempt[]>(ids.map((id) => [id, [attempt(0, { sessionId: id })]]));

function journey(groups: Partial<PackLearning['groups'][number]>[], packId = 'pack'): PackLearning {
  return {
    version: 1,
    packId,
    preferences: {
      groupSize: 10,
      objective: 'balanced',
      retrieval: 'mixed',
      includePrevious: true,
    },
    completedCollection: false,
    packDeleted: false,
    deletedVocabularyIds: [],
    groups: groups.map((group, i) => ({
      id: `g${i}`,
      wordIds: ['w'],
      introduced: {},
      phase: 'practice',
      sessionIds: [],
      checkSkipped: false,
      finishedEarly: false,
      ...group,
    })),
  };
}
const introductionTime = (groupId: string, day = today, packId = 'pack'): StudyTime => ({
  id: crypto.randomUUID(),
  day,
  exercise: 'introduction',
  packId,
  groupId,
  durationMs: 1000,
});

describe('sessions completed today', () => {
  it('is zero without completed sessions', () => {
    expect(sessionsCompletedOn(today, [], new Map(), [], [])).toBe(0);
  });

  it('counts each completed practice, guided, difficult and exam session once, on its end day', () => {
    const sessions = [
      session('ordinary'),
      session('guided', { guided: { packId: 'pack', groupId: 'g0', phase: 'check' } }),
      session('difficult:pack:1'),
      // A submitted or expired exam counts even without a saved answer.
      session('exam', {
        exam: { policy: 'sections-v1', sections: [], responses: {}, entered: [] },
      }),
      session('legacy-exam', { officialExam: { packId: 'pack', contents: 'x' } }),
      // Started yesterday, ended today: today.
      session('overnight', { startedAt: noon(yesterday) }),
      // Ended yesterday: not today.
      session('earlier', { endedAt: noon(yesterday) }),
    ];
    const attempts = answered('ordinary', 'guided', 'difficult:pack:1', 'overnight', 'earlier');
    expect(sessionsCompletedOn(today, sessions, attempts, [], [])).toBe(6);
    expect(sessionsCompletedOn(yesterday, sessions, attempts, [], [])).toBe(1);
  });

  it('counts practice finished early with saved results, never one with none', () => {
    const sessions = [session('finished'), session('empty')];
    expect(sessionsCompletedOn(today, sessions, answered('finished'), [], [])).toBe(1);
  });

  it('excludes active, paused and abandoned sessions', () => {
    const sessions = [
      session('active', { status: 'active', endedAt: undefined }),
      session('paused-exam', {
        status: 'active',
        endedAt: undefined,
        exam: { policy: 'sections-v1', sections: [], responses: {}, entered: [] },
      }),
      session('abandoned', { status: 'abandoned' }),
    ];
    const attempts = answered('active', 'paused-exam', 'abandoned');
    expect(sessionsCompletedOn(today, sessions, attempts, [], [])).toBe(0);
  });

  it('counts guided practice finished early once, and again only when the resumed row ends', () => {
    const early = session('guided-practice', {
      status: 'abandoned',
      guided: { packId: 'pack', groupId: 'g0', phase: 'practice' },
    });
    const finished = journey([
      { phase: 'practice', finishedEarly: true, resumeSessionId: early.id },
    ]);
    const attempts = answered(early.id);
    expect(sessionsCompletedOn(today, [early], attempts, [finished], [])).toBe(1);
    // Resumed: the same row is active again without an end.
    const resumed = { ...early, status: 'active' as const, endedAt: undefined };
    const reopened = journey([{ phase: 'practice' }]);
    expect(sessionsCompletedOn(today, [resumed], attempts, [reopened], [])).toBe(0);
    // Completed later the same day: still one.
    const done = { ...resumed, status: 'completed' as const, endedAt: noon(today) };
    expect(sessionsCompletedOn(today, [done], attempts, [reopened], [])).toBe(1);
    // An early finish without answers has no saved results.
    expect(sessionsCompletedOn(today, [early], new Map(), [finished], [])).toBe(0);
  });

  it('D24 A: counts guided practice finished early, resumed and ended the next day once, on that day', () => {
    const early = session('guided-across-days', {
      status: 'abandoned',
      startedAt: noon(yesterday),
      endedAt: noon(yesterday),
      guided: { packId: 'pack', groupId: 'g0', phase: 'practice' },
    });
    const finished = journey([
      { phase: 'practice', finishedEarly: true, resumeSessionId: early.id },
    ]);
    const attempts = answered(early.id);
    expect(sessionsCompletedOn(yesterday, [early], attempts, [finished], [])).toBe(1);
    // Resumed and completed today: the same row now ends today, so it counts once, today.
    const done = { ...early, status: 'completed' as const, endedAt: noon(today) };
    const reopened = journey([{ phase: 'practice' }]);
    expect(sessionsCompletedOn(yesterday, [done], attempts, [reopened], [])).toBe(0);
    expect(sessionsCompletedOn(today, [done], attempts, [reopened], [])).toBe(1);
  });

  it('counts an introduction once when its discovery ended today', () => {
    const journeys = [
      journey([
        { id: 'done', phase: 'practice' },
        { id: 'in-progress', phase: 'discover' },
        { id: 'stopped', phase: 'discover', finishedEarly: true },
        { id: 'done-earlier', phase: 'complete' },
      ]),
    ];
    const time = [
      introductionTime('done'),
      // Several rows (checkpoints, other devices) are still one introduction.
      introductionTime('done'),
      introductionTime('in-progress'),
      introductionTime('stopped'),
      // The same group ID in another pack is another introduction.
      introductionTime('done', today, 'other-pack'),
    ];
    expect(sessionsCompletedOn(today, [], new Map(), journeys, time)).toBe(2);
    // Introductions whose time was recorded on another day are not today's.
    // An introduction whose time was recorded on an earlier day ended then.
    expect(
      sessionsCompletedOn(today, [], new Map(), journeys, [
        introductionTime('done-earlier', yesterday),
      ]),
    ).toBe(0);
  });

  it('follows the local day of the end time', () => {
    const late = new Date(2026, 11, 11, 23, 59, 59).toISOString();
    const early = new Date(2026, 11, 12, 0, 0, 1).toISOString();
    const sessions = [session('late', { endedAt: late }), session('early', { endedAt: early })];
    const attempts = answered('late', 'early');
    expect(localDay(Date.parse(late))).toBe(yesterday);
    expect(sessionsCompletedOn(yesterday, sessions, attempts, [], [])).toBe(1);
    expect(sessionsCompletedOn(today, sessions, attempts, [], [])).toBe(1);
  });

  it('counts an introduction across midnight once, on the day it ended (D23)', () => {
    const journeys = [journey([{ id: 'overnight', phase: 'practice' }])];
    // Discovery started before midnight and ended after it: time on both days.
    const time = [introductionTime('overnight', yesterday), introductionTime('overnight')];
    expect(sessionsCompletedOn(today, [], new Map(), journeys, time)).toBe(1);
    expect(sessionsCompletedOn(yesterday, [], new Map(), journeys, time)).toBe(0);
    // Still in discovery after midnight: not counted on either day.
    const open = [journey([{ id: 'overnight', phase: 'discover' }])];
    expect(sessionsCompletedOn(yesterday, [], new Map(), open, time)).toBe(0);
    expect(sessionsCompletedOn(today, [], new Map(), open, time)).toBe(0);
  });

  it('counts an introduction finished early and resumed on a later day once, when it ends', () => {
    const time = [introductionTime('g0', yesterday), introductionTime('g0')];
    const stopped = [journey([{ id: 'g0', phase: 'discover', finishedEarly: true }])];
    // Finished early yesterday with time only on that day: yesterday.
    expect(
      sessionsCompletedOn(yesterday, [], new Map(), stopped, [introductionTime('g0', yesterday)]),
    ).toBe(1);
    // Resumed and completed today: one introduction, today.
    const done = [journey([{ id: 'g0', phase: 'practice' }])];
    expect(sessionsCompletedOn(today, [], new Map(), done, time)).toBe(1);
    expect(sessionsCompletedOn(yesterday, [], new Map(), done, time)).toBe(0);
  });

  it('records each completed session’s packs for pack-scoped Statistics', () => {
    const sessions = [
      session('guided', { guided: { packId: 'pack', groupId: 'g0', phase: 'practice' } }),
      session('exam', {
        officialExam: { packId: 'other', contents: 'x' },
        exam: { policy: 'sections-v1', sections: [], responses: {}, entered: [] },
      }),
      session('custom', {
        config: { packIds: ['pack', 'other'] } as Session['config'],
        endedAt: noon(yesterday),
      }),
    ];
    const journeys = [journey([{ id: 'g1', phase: 'practice' }], 'intro-pack')];
    const completed = completedSessions(sessions, answered('guided', 'custom'), journeys, [
      introductionTime('g1', today, 'intro-pack'),
    ]);
    expect(completed).toEqual([
      { day: today, packIds: ['pack'] },
      { day: today, packIds: ['other'] },
      { day: yesterday, packIds: ['pack', 'other'] },
      { day: today, packIds: ['intro-pack'] },
    ]);
  });
});
