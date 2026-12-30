import { readCredits } from '../progression/credit';
import { readDismissals } from '../progression/dismissals';
import { db } from '../db/database';
import { defaultSettings, type Config, type ExamState, type Word } from '../domain/models';
import { historyInTransaction } from '../analytics/attemptHistory';
import { allRows } from '../db/tableObserver';
import { sessionsInTransaction } from '../analytics/savedSessions';
import { activeSessions } from '../domain/savedSession';
import { startSession } from '../practice/engine';
import { finalExamConfig, learnedPracticeConfig, preparationConfig } from '../progression/policy';
import { sessionHref } from './activity';
import { readinessQuestionCount } from './models';
import { orderedMembers } from './policy';
import { packProgression } from './progression';
import { isActiveRecallCheck } from './reconcile';
import { startLearning, syncLearning } from './service';

/** Begin an official exam; with `plan`, exactly the plan the entrance showed (D14). */
export function startOfficialExam(
  base: Config,
  packId: string,
  members: Word[],
  contents: string,
  plan?: { seed: number; sections: ExamState['sections'] },
) {
  return startSession(finalExamConfig(base, packId, members), false, { packId, contents }, plan);
}

export const examEntranceHref = (packId: string) => `/packs/${packId}/exam`;

export function continuePack(packId: string, resume = true) {
  return db.transaction('rw', db.library, async () => {
    const [pack, words, saved, sessions, attempts, examples, settings, credits, dismissals] =
      await Promise.all([
        db.packs.get(packId),
        allRows(db.words),
        db.packLearning.get(packId),
        sessionsInTransaction(db),
        historyInTransaction(db),
        allRows(db.examples),
        db.settings.get('user'),
        readCredits(db.metadata),
        readDismissals(db.metadata),
      ]);
    if (!pack) throw new Error('This pack no longer exists.');
    const members = orderedMembers(words, packId, pack.wordOrder);
    const hasRecallCheck =
      saved?.groups.some((group) => group.phase === 'check') ||
      activeSessions(sessions).some((session) => isActiveRecallCheck(session, packId));
    if (hasRecallCheck) await syncLearning(packId);
    const stage = packProgression(
      packId,
      members,
      hasRecallCheck ? await db.packLearning.get(packId) : saved,
      hasRecallCheck ? await sessionsInTransaction(db) : sessions,
      attempts,
      examples,
      undefined,
      credits,
    );
    if (stage.active) {
      if (resume) return sessionHref(stage.active);
      throw new Error('This pack has an ongoing session. Open the pack to resume it.');
    }
    if (stage.next === 'introduce' || stage.next === 'finish-intro') {
      await startLearning(packId, stage.next === 'introduce');
      return `/packs/${packId}/learn`;
    }
    if (stage.next === 'empty') return `/packs/${packId}/overview`;
    const base = (settings ?? defaultSettings).config;
    // A new final exam opens its entrance, which shows the generated plan before it begins.
    if (stage.next === 'exam') return examEntranceHref(packId);
    const scope =
      stage.next === 'group-practice'
        ? {
            allowed: stage.practiceWords,
            newest: new Set(stage.group?.wordIds),
            examples: stage.availableExamples,
          }
        : undefined;
    const config =
      stage.next === 'learned' || stage.next === 'exam-review'
        ? learnedPracticeConfig(base, packId, saved?.preferences.learnedQuestionCount)
        : preparationConfig(
            base,
            packId,
            members,
            attempts,
            examples,
            scope,
            readinessQuestionCount(saved?.preferences),
            credits,
            saved?.preferences.objective,
            dismissals,
          );
    if (scope && !hasRecallCheck) await syncLearning(packId);
    return sessionHref(
      await startSession({
        ...config,
        introducedOnly: true,
        preparationGroupId: scope ? stage.group?.id : undefined,
      }),
    );
  });
}
