import { describe, expect, it } from 'vitest';
import { groupAttempts, metricsByWord } from '../analytics/metrics';
import {
  defaultConfig,
  type Attempt,
  type Config,
  type Session,
  type Word,
} from '../domain/models';
import { guidedFixture } from '../guided/fixture';
import type { PackLearning } from '../guided/models';
import { attempt } from '../test-fixtures';
import { homeActivity, type HomeLibrary } from './homeActivity';

// v0.16.3 (issue #14): Home's hero follows the ongoing activity, otherwise the last one with
// Practice for its scope. Synthetic data only.

const packId = 'guided-pack';
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 10, minute)).toISOString();

function session(id: string, config: Partial<Config>, overrides: Partial<Session> = {}): Session {
  return {
    id,
    config: { ...defaultConfig, packIds: [], ...config },
    seed: 1,
    questions: [],
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: 10,
    status: 'completed',
    startedAt: at(0),
    endedAt: at(5),
    ...overrides,
  };
}
const answered = (sessionId: string, words: Word[], minute = 1, result = 'correct' as const) =>
  words.map((word, i) =>
    attempt(i, {
      id: `${sessionId}-${i}`,
      sessionId,
      vocabularyId: word.id,
      questionId: `${sessionId}-q${i}`,
      phase: 'initial',
      result,
      timestamp: at(minute),
    }),
  );
const journey = (words: Word[], phase: 'discover' | 'complete' = 'complete'): PackLearning => ({
  version: 1,
  packId,
  preferences: { groupSize: 10, objective: 'balanced', retrieval: 'typed', includePrevious: true },
  completedCollection: false,
  packDeleted: false,
  deletedVocabularyIds: [],
  groups: [
    {
      id: 'g1',
      wordIds: words.slice(0, 10).map(({ id }) => id),
      introduced:
        phase === 'complete'
          ? Object.fromEntries(words.slice(0, 10).map(({ id }) => [id, { source: 'discovered' }]))
          : { [words[0].id]: { source: 'discovered' } },
      phase,
      sessionIds: [],
      checkSkipped: false,
      finishedEarly: false,
    },
  ],
});

function library(sessions: Session[], attempts: Attempt[], extra: Partial<HomeLibrary> = {}) {
  const f = guidedFixture(15, false);
  const words = extra.words ?? f.words;
  const attemptsByWord = groupAttempts(attempts);
  const attemptsBySession = new Map<string, Attempt[]>();
  for (const a of attempts)
    attemptsBySession.set(a.sessionId, [...(attemptsBySession.get(a.sessionId) ?? []), a]);
  return {
    words,
    packs: f.packs,
    examples: [],
    sessions,
    attempts,
    attemptsByWord,
    attemptsBySession,
    metrics: metricsByWord(attempts),
    journeys: [journey(words)],
    config: defaultConfig,
    ...extra,
  } satisfies HomeLibrary;
}
const words = guidedFixture(15, false).words;

describe('Home Continue learning (v0.16.3)', () => {
  it('starts with the first pack, or the pack journey before any session', () => {
    // The first pack by name, as before (PA-07).
    expect(homeActivity(library([], [], { journeys: [] }))).toMatchObject({
      kind: 'first',
      suggested: { id: 'shared-pack' },
    });
    expect(homeActivity(library([], [], { words: [], journeys: [] }))).toEqual({
      kind: 'first',
      suggested: undefined,
    });
    expect(homeActivity(library([], []))).toMatchObject({ kind: 'pack', pack: { id: packId } });
  });

  it('follows the ongoing difficult-word session, not the pack practiced earlier', () => {
    const pack = session('pack', { packIds: [packId], packActivity: 'practice' });
    const difficult = session(
      'isolated-1',
      { isolated: true, selection: 'weak' },
      { status: 'active', endedAt: undefined, startedAt: at(10), planned: 10 },
    );
    const activity = homeActivity(
      library(
        [pack, difficult],
        [...answered('pack', words.slice(0, 3)), ...answered('isolated-1', words.slice(0, 2), 11)],
      ),
    );
    expect(activity).toMatchObject({
      kind: 'ongoing',
      session: { id: 'isolated-1' },
      type: 'Difficult words',
      scope: 'All vocabulary',
      answered: 2,
      planned: 10,
      action: 'Resume practice',
    });
  });

  it('names an ongoing exam with its saved responses and Resume exam', () => {
    const exam = session('exam', { packIds: [packId], mode: 'exam', packActivity: 'exam' }, {
      status: 'active',
      endedAt: undefined,
      officialExam: { packId, contents: 'x' },
      exam: {
        policy: 'sections-v1',
        sections: [],
        responses: Object.fromEntries(
          ['a', 'b'].map((id) => [
            id,
            { kind: 'answer' as const, answer: 'x', durationMs: 1, updatedAt: at(1) },
          ]),
        ),
        entered: [],
      },
    } as Partial<Session>);
    expect(homeActivity(library([exam], []))).toMatchObject({
      kind: 'ongoing',
      type: 'Final exam',
      scope: 'Synthetic 15-word pack',
      answered: 2,
      action: 'Resume exam',
    });
  });

  it('shows an introduction in progress when it is more recent than a paused session', () => {
    const paused = session(
      'custom',
      {},
      { status: 'active', endedAt: undefined, startedAt: at(1) },
    );
    const lib = library([paused], answered('custom', words.slice(0, 1), 2), {
      journeys: [journey(words, 'discover')],
    });
    lib.packs = lib.packs.map((pack) =>
      pack.id === packId ? { ...pack, lastLearningAt: at(30) } : pack,
    );
    expect(homeActivity(lib)).toMatchObject({
      kind: 'introduction',
      pack: { id: packId },
      stage: { action: 'Resume introduction' },
    });
    // The paused session wins once it is the more recent activity.
    lib.packs = lib.packs.map((pack) => ({ ...pack, lastLearningAt: at(0) }));
    expect(homeActivity(lib)).toMatchObject({ kind: 'ongoing', session: { id: 'custom' } });
  });

  it('continues the pack after its group practice and keeps a pack difficult scope', () => {
    const group = session(
      'group',
      { packIds: [packId] },
      { guided: { packId, groupId: 'g1', phase: 'practice' } },
    );
    const activity = homeActivity(library([group], answered('group', words.slice(0, 10))));
    expect(activity).toMatchObject({
      kind: 'last',
      summary: { type: 'Group 1 practice' },
      practice: { kind: 'pack', pack: { id: packId } },
    });
    const difficult = session('isolated-pack', {
      packIds: [packId],
      packActivity: 'difficult',
      isolated: true,
      selection: 'weak',
    });
    const marked = words.map((word, i) => ({ ...word, manuallyDifficult: i < 3 }));
    expect(
      homeActivity(
        library([difficult], answered('isolated-pack', marked.slice(0, 3)), { words: marked }),
      ),
    ).toMatchObject({
      kind: 'last',
      practice: { kind: 'difficult', count: 3, config: { packIds: [packId], isolated: true } },
    });
  });

  it('repeats library-wide difficult words and custom practice, or says nothing is eligible', () => {
    const global = session('isolated-2', { isolated: true, selection: 'weak' });
    const marked = words.map((word, i) => ({ ...word, manuallyDifficult: i < 2 }));
    expect(
      homeActivity(
        library([global], answered('isolated-2', marked.slice(0, 1)), { words: marked }),
      ),
    ).toMatchObject({
      kind: 'last',
      summary: { type: 'Difficult words', scope: 'All vocabulary' },
      practice: { kind: 'difficult', count: 2, config: { packIds: [] } },
    });
    expect(
      homeActivity(library([global], answered('isolated-2', words.slice(0, 1)))),
    ).toMatchObject({ practice: { kind: 'difficult', count: 0 } });
    const custom = session('custom', { count: 5 });
    expect(homeActivity(library([custom], answered('custom', words.slice(0, 2))))).toMatchObject({
      practice: { kind: 'custom', eligible: true, config: { count: 5 } },
    });
    const archived = words.map((word) => ({ ...word, archived: true }));
    expect(
      homeActivity(library([custom], answered('custom', words.slice(0, 2)), { words: archived })),
    ).toMatchObject({ practice: { kind: 'custom', eligible: false } });
  });

  it('continues a pack studied after the last session ended', () => {
    const custom = session('custom', {}, { endedAt: at(5) });
    const lib = library([custom], answered('custom', words.slice(0, 2), 4));
    expect(homeActivity(lib)).toMatchObject({ kind: 'last', session: { id: 'custom' } });
    lib.packs = lib.packs.map((pack) =>
      pack.id === packId ? { ...pack, lastLearningAt: at(20) } : pack,
    );
    expect(homeActivity(lib)).toMatchObject({ kind: 'pack', pack: { id: packId } });
  });

  it('never reruns a scored exam and never falls back to another pack', () => {
    const final = session(
      'final',
      { packIds: [packId], mode: 'exam', packActivity: 'exam' },
      { officialExam: { packId, contents: 'x' } },
    );
    const finalActivity = homeActivity(library([final], answered('final', words.slice(0, 3))));
    expect(finalActivity).toMatchObject({ kind: 'last', practice: { kind: 'pack' } });
    if (finalActivity.kind === 'last' && finalActivity.practice.kind === 'pack')
      expect(finalActivity.practice.stage.next).not.toBe('exam');
    const practiceExam = session('practice-exam', { mode: 'exam' });
    expect(
      homeActivity(library([practiceExam], answered('practice-exam', words.slice(0, 2)))),
    ).toMatchObject({ practice: { kind: 'results' } });
    const gone = session('gone', { packIds: ['deleted-pack'], packActivity: 'practice' });
    expect(homeActivity(library([gone], answered('gone', words.slice(0, 2))))).toMatchObject({
      kind: 'last',
      summary: { scope: 'Unavailable pack' },
      practice: { kind: 'unavailable' },
    });
  });

  it('offers difficult practice after it was the last activity, whatever pack came before (67A)', () => {
    const failed = words.slice(0, 2).flatMap((word, i) =>
      [0, 1].map((n) => ({
        ...answered(`miss-${n}`, [word], n, 'incorrect' as 'correct')[0],
        id: `miss-${i}-${n}`,
        skill: 'meaning' as const,
      })),
    );
    const pack = session(
      'pack-session',
      { packIds: [packId], packActivity: 'practice' },
      { endedAt: at(20) },
    );
    const difficult = session('isolated-latest', { selection: 'weak' }, { endedAt: at(40) });
    const result = homeActivity(
      library(
        [pack, difficult],
        [
          ...failed,
          ...answered(pack.id, [words[3]], 20),
          ...answered(difficult.id, [words[0]], 40),
        ],
      ),
    );
    expect(result).toMatchObject({
      kind: 'last',
      session: { id: 'isolated-latest' },
      practice: { kind: 'difficult', count: 2 },
    });
  });

  it('shows the pack’s own status during a pack session, not during library practice', () => {
    const active = session(
      'active-pack',
      { packIds: [packId], packActivity: 'preparation', preparation: true },
      { status: 'active', endedAt: undefined },
    );
    const result = homeActivity(library([active], answered(active.id, [words[0]])));
    expect(result.kind === 'ongoing' && result.stage?.nextGroupUnlock).toBeTruthy();
    const custom = session('custom', {}, { status: 'active', endedAt: undefined });
    const other = homeActivity(library([custom], answered(custom.id, [words[0]])));
    expect(other.kind === 'ongoing' && other.stage).toBeUndefined();
  });
});
