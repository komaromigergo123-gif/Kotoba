import type { wordMetrics } from '../analytics/metrics';
import {
  isolatedSessionId,
  type Attempt,
  type Config,
  type Example,
  type Pack,
  type Session,
  type Word,
} from '../domain/models';
import { packSessionId, recentPacks, sessionResumeAction } from '../guided/activity';
import type { PackLearning } from '../guided/models';
import { difficultScope, introducedInPacks, packProgression } from '../guided/progression';
import { selectPool } from '../practice/engine';
import { difficultPracticeConfig } from '../practice/quickPractice';
import { packDifficultConfig } from '../progression/policy';
import { packDifficultPool } from '../progression/DifficultWords';
import {
  latestSession,
  sessionScope,
  sessionSummary,
  sessionTypeName,
  titledByPack,
} from './lastSession';

export type HomeLibrary = {
  words: Word[];
  packs: Pack[];
  examples: Example[];
  sessions: Session[];
  attempts: Attempt[];
  attemptsByWord: Map<string, Attempt[]>;
  attemptsBySession: Map<string, Attempt[]>;
  metrics: Map<string, Metrics>;
  journeys: PackLearning[];
  config: Config;
  /** Words with familiarity credit (D39); absent reads none. */
  credits?: ReadonlySet<string>;
};

type Stage = ReturnType<typeof packProgression>;
type Metrics = ReturnType<typeof wordMetrics>;

/** How the idle hero's primary action practices the last activity's scope again (v0.16.3). */
export type HomePractice =
  /** The pack's own continuation, exactly as its card: never a scored exam rerun. */
  | { kind: 'pack'; pack: Pack; stage: Stage }
  | { kind: 'difficult'; config: Config; count: number }
  | { kind: 'custom'; config: Config; eligible: boolean }
  /** Practice exams and assessments are retaken from their results, deliberately. */
  | { kind: 'results' }
  /** The scope no longer exists (a deleted pack): no fallback to another pack. */
  | { kind: 'unavailable' };

export type HomeActivity =
  | {
      kind: 'ongoing';
      session: Session;
      type: string;
      scope: string;
      /** The pack's name leads; otherwise the activity does and the scope is secondary. */
      titledByPack: boolean;
      answered: number;
      planned?: number;
      action: string;
      /** The pack's own status during a pack session, never its session progress. */
      stage?: Stage;
    }
  | { kind: 'introduction'; pack: Pack; stage: Stage }
  | {
      kind: 'last';
      session: Session;
      summary: ReturnType<typeof sessionSummary>;
      titledByPack: boolean;
      practice: HomePractice;
    }
  /** A pack journey without a later session, or the first pack to start (PA-07). */
  | { kind: 'pack'; pack: Pack; stage: Stage }
  | { kind: 'first'; suggested?: Pack };

const members = (words: Word[], packId: string) =>
  words.filter((word) => !word.archived && word.packIds.includes(packId));

function stageOf(library: HomeLibrary, pack: Pack) {
  const own = members(library.words, pack.id);
  return packProgression(
    pack.id,
    own,
    library.journeys.find((journey) => journey.packId === pack.id),
    library.sessions,
    own.flatMap((word) => library.attemptsByWord.get(word.id) ?? []),
    library.examples,
    library.attemptsBySession,
    library.credits,
  );
}

/** The last activity's scope, practiced again the way its own results page would. */
export function homePractice(session: Session, library: HomeLibrary): HomePractice {
  const { words, attempts, metrics, journeys, config } = library;
  const packId = packSessionId(session);
  const isolated = isolatedSessionId(session.id) || session.guided?.phase === 'difficult';
  if (packId) {
    const pack = library.packs.find(({ id }) => id === packId);
    if (!pack) return { kind: 'unavailable' };
    const stage = stageOf(library, pack);
    if (!isolated) return { kind: 'pack', pack, stage };
    // The pack's Difficult words, with the same scope and pool as its card (D10).
    const scope = difficultScope(
      journeys.find((journey) => journey.packId === packId),
      stage.group?.id,
    );
    const difficult = packDifficultConfig(config, pack.id, scope.groupId);
    return {
      kind: 'difficult',
      config: difficult,
      count: packDifficultPool(words, difficult, scope.introduced, metrics).length,
    };
  }
  if (session.config.mode && session.config.mode !== 'practice') return { kind: 'results' };
  const { packIds, wordIds } = session.config;
  if (isolated) {
    // The same options over the library or the selected packs' introduced words, like the
    // session's results.
    const difficult = difficultPracticeConfig(session.config, packIds, wordIds);
    const allowed = packIds.length
      ? introducedInPacks(
          words,
          packIds.map((id) => journeys.find((journey) => journey.packId === id)),
          packIds,
        )
      : undefined;
    const pool = allowed ? words.filter((word) => allowed.has(word.id)) : words;
    return {
      kind: 'difficult',
      config: difficult,
      count: selectPool(pool, attempts, difficult, metrics).length,
    };
  }
  const missing = packIds.some((id) => !library.packs.some((pack) => pack.id === id));
  if (missing) return { kind: 'unavailable' };
  return {
    kind: 'custom',
    config: session.config,
    eligible: selectPool(words, attempts, session.config, metrics).length > 0,
  };
}

/** Questions answered so far: saved exam responses, otherwise initial answers. */
function answeredCount(session: Session, attempts: Attempt[]) {
  if (session.exam) return Object.keys(session.exam.responses).length;
  return new Set(
    attempts
      .filter(
        (a) =>
          !a.preparationSupport &&
          a.exercise !== 'introduction' &&
          (!a.phase || a.phase === 'initial'),
      )
      .map((a) => a.questionId),
  ).size;
}

const activityTime = (session: Session, attempts: Attempt[]) =>
  attempts.reduce(
    (latest, a) => (a.timestamp > latest ? a.timestamp : latest),
    session.endedAt ?? session.startedAt,
  );

/**
 * What Home's Continue learning hero shows (v0.16.3, issue #14): the ongoing activity wherever it
 * is (an unfinished session or a group introduction, the more recent first), otherwise the last
 * study activity with a Practice action for its scope, otherwise the pack journey or first use.
 */
export function homeActivity(library: HomeLibrary): HomeActivity {
  const { words, packs, sessions, attempts, attemptsBySession, journeys } = library;
  const latest = latestSession(sessions, attemptsBySession);
  const available = words.filter((word) => !word.archived);
  const packIds = new Set(available.flatMap((word) => word.packIds));
  const withWords = packs.filter(({ id }) => packIds.has(id));
  const journeyPacks = new Set(
    journeys
      .filter((journey) => !journey.packDeleted && journey.groups.length)
      .map((journey) => journey.packId),
  );
  const recent = recentPacks(withWords, sessions, attempts, true, journeyPacks)[0];
  const recentStage = recent && stageOf(library, recent);
  // A group introduction in progress has no session of its own: the pack's stage tells it.
  const introducing =
    recent &&
    recentStage &&
    !recentStage.active &&
    recentStage.next === 'finish-intro' &&
    recentStage.group?.phase === 'discover'
      ? { pack: recent, stage: recentStage }
      : undefined;
  const ongoing = latest?.status === 'active' ? latest : undefined;
  if (introducing) {
    const sessionAt = ongoing && activityTime(ongoing, attemptsBySession.get(ongoing.id) ?? []);
    if (!sessionAt || (introducing.pack.lastLearningAt ?? '') > sessionAt)
      return { kind: 'introduction', ...introducing };
  }
  if (ongoing) {
    const own = attemptsBySession.get(ongoing.id) ?? [];
    const pack = packs.find(({ id }) => id === packSessionId(ongoing));
    return {
      kind: 'ongoing',
      session: ongoing,
      type: sessionTypeName(ongoing, journeys, library.config),
      titledByPack: titledByPack(ongoing),
      scope: sessionScope(ongoing, packs),
      answered: answeredCount(ongoing, own),
      planned: ongoing.config.unlimited ? undefined : ongoing.planned || undefined,
      action: sessionResumeAction(ongoing),
      stage: pack && !ongoing.exam && titledByPack(ongoing) ? stageOf(library, pack) : undefined,
    };
  }
  // A pack studied more recently than the last session ended (an introduction, or a pack
  // session finished without answers) is the last activity: continue that pack.
  if (latest && recent && recentStage && packSessionId(latest) !== recent.id) {
    const packAt = sessions
      .filter((session) => packSessionId(session) === recent.id)
      .reduce((time, session) => {
        const at = activityTime(session, attemptsBySession.get(session.id) ?? []);
        return at > time ? at : time;
      }, recent.lastLearningAt ?? '');
    if (packAt >= activityTime(latest, attemptsBySession.get(latest.id) ?? []))
      return { kind: 'pack', pack: recent, stage: recentStage };
  }
  if (latest)
    return {
      kind: 'last',
      session: latest,
      summary: sessionSummary(
        latest,
        attemptsBySession.get(latest.id) ?? [],
        packs,
        journeys,
        undefined,
        library.config,
      ),
      titledByPack: titledByPack(latest),
      practice: homePractice(latest, library),
    };
  if (recent && recentStage) return { kind: 'pack', pack: recent, stage: recentStage };
  return { kind: 'first', suggested: recentPacks(withWords, sessions, attempts)[0] };
}
