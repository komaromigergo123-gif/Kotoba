import { percent, summarize } from '../analytics/metrics';
import {
  isolatedSessionId,
  ownSessionView,
  type Attempt,
  type Config,
  type Pack,
} from '../domain/models';
import { packSessionId, sessionHref, sessionResumeAction } from '../guided/activity';
import { hasPractice, sessionLastAttempt } from '../analytics/sessionEvidence';
import type { SavedSession } from '../domain/savedSession';
import type { PackLearning } from '../guided/models';
import { quickPractice } from '../practice/quickPractice';
import { examResult, formatScore } from '../progression/policy';
import { officialExamStatus } from '../progression/examHistory';

/** Practice attempts that name a practiced word: no matching filler and no introduction card. */
const practiced = (attempts: Attempt[]) =>
  attempts.filter((a) => !a.preparationSupport && a.exercise !== 'introduction');

/** When a session was last active: its end or start, or a later answer. */
export function lastActivity(session: SavedSession, attempts: ReadonlyMap<string, Attempt[]>) {
  const own = session.endedAt ?? session.startedAt;
  const answered = sessionLastAttempt(attempts, session.id);
  return answered > own ? answered : own;
}

/**
 * The session Home shows (v0.16.2): an unfinished session takes priority, otherwise the most
 * recently ended one with answers. Abandoned (retired) sessions and empty finishes are left out.
 */
export function latestSession(sessions: SavedSession[], attemptsBySession: Map<string, Attempt[]>) {
  const newest = (candidates: SavedSession[]) =>
    candidates
      .map((session) => ({ session, at: lastActivity(session, attemptsBySession) }))
      .sort((a, b) => b.at.localeCompare(a.at) || b.session.id.localeCompare(a.session.id))[0]
      ?.session;
  const active = newest(
    sessions.filter((s) => s.status === 'active' && s.guided?.phase !== 'check'),
  );
  if (active) return active;
  return newest(
    sessions.filter(
      (s) =>
        s.status === 'completed' &&
        !!s.endedAt &&
        (!!s.officialExam || hasPractice(attemptsBySession, s.id)),
    ),
  );
}

export function sessionTypeName(
  session: SavedSession,
  journeys: PackLearning[] = [],
  /** The saved Quick practice preferences, to name sessions saved before v0.17.1. */
  quick?: Config,
) {
  if (session.officialExam) return 'Final exam';
  if (session.config.mode === 'assessment') return 'Assessment';
  if (session.config.mode === 'exam') return 'Practice exam';
  if (isolatedSessionId(session.id) || session.guided?.phase === 'difficult')
    return 'Difficult words';
  if (session.guided) {
    const groups = journeys.find((j) => j.packId === session.guided!.packId)?.groups ?? [];
    const index = groups.findIndex((g) => g.id === session.guided!.groupId);
    return index >= 0 ? `Group ${index + 1} practice` : 'Group practice';
  }
  if (packSessionId(session)) return 'Pack practice';
  if (session.config.wordIds?.length) return 'Practice';
  return session.activity === 'quick' || (!session.activity && quickConfig(session.config, quick))
    ? 'Quick practice'
    : 'Custom practice';
}

/** A session from before v0.17.1 kept no activity: Quick practice when it used its settings. */
function quickConfig(config: Config, preferences?: Config) {
  if (!preferences) return false;
  const quick = quickPractice(preferences);
  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((value) => b.includes(value));
  return (
    config.unlimited === quick.unlimited &&
    (config.unlimited || config.count === quick.count) &&
    config.selection === quick.selection &&
    (config.objective ?? 'balanced') === (quick.objective ?? 'balanced') &&
    !!config.adaptive === !!quick.adaptive &&
    same(config.packIds, quick.packIds) &&
    same(config.exercises, quick.exercises)
  );
}

/**
 * What a session's Home card leads with (v0.17.1): the pack it studies, otherwise the activity
 * itself. Difficult words, Quick and Custom practice are the activity whatever they draw on.
 */
export const titledByPack = (session: SavedSession) =>
  !!packSessionId(session) &&
  !isolatedSessionId(session.id) &&
  session.guided?.phase !== 'difficult';

export function sessionScope(session: SavedSession, packs: Pack[]) {
  const packId = packSessionId(session);
  const ids = packId ? [packId] : session.config.packIds;
  const names = ids.flatMap((id) => packs.find((pack) => pack.id === id)?.name ?? []);
  if (!ids.length) return session.config.wordIds?.length ? 'Selected words' : 'All vocabulary';
  if (!names.length) return ids.length === 1 ? 'Unavailable pack' : 'Unavailable packs';
  return names.length > 2 ? `${names.length} packs` : names.join(', ');
}

function when(iso: string, today = new Date()) {
  const date = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(today) - day(date)) / 86_400_000);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The Home card's content, from the saved session and its attempts only. */
export function sessionSummary(
  session: SavedSession,
  attempts: Attempt[],
  packs: Pack[],
  journeys: PackLearning[] = [],
  today = new Date(),
  quick?: Config,
) {
  const own = practiced(attempts);
  const words = new Set(own.map((a) => a.vocabularyId)).size;
  const active = session.status === 'active';
  const details: string[] = [];
  if (active) {
    const answered = new Set(
      own.filter((a) => !a.phase || a.phase === 'initial').map((a) => a.questionId),
    ).size;
    details.push(
      session.config.unlimited || !session.planned
        ? `${plural(answered, 'question')} answered`
        : `${answered} of ${plural(session.planned, 'question')} answered`,
    );
  } else {
    details.push(when(session.endedAt ?? session.startedAt, today));
    if (words) details.push(plural(words, 'word'));
    if (session.officialExam) {
      const result = examResult(session, attempts);
      details.push(`Score ${formatScore(result.score)}%`, officialExamStatus(result));
    } else {
      const { accuracy } = summarize(isolatedSessionId(session.id) ? own.map(ownSessionView) : own);
      if (accuracy !== null) details.push(`Accuracy ${percent(accuracy)}`);
    }
  }
  // Group results are shown on the pack's learning page; ordinary results have their own link.
  const href = active ? sessionHref(session) : session.guided ? undefined : sessionHref(session);
  return {
    active,
    /** Practicing it again is the same activity. */
    activity: session.activity,
    type: sessionTypeName(session, journeys, quick),
    scope: sessionScope(session, packs),
    details,
    href: href && isolatedSessionId(session.id) && !active ? `${href}&from=home` : href,
    action: active ? sessionResumeAction(session) : 'View results',
  };
}
