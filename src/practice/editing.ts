import { availablePackExamples, introducedInPacks, recordPackUnlocks } from '../guided/progression';
import { isPackPractice } from '../progression/skills';
import { introducedIds } from '../guided/policy';
import { db } from '../db/database';
import { japanese, now, plannedCount, type Question, type Word } from '../domain/models';
import { registry, replacementExercise, seeded } from './exercises';
import { protectedAnswers } from './readings';
import { permittedExercises } from './policy';
import { exerciseEligible, libraryWords } from './engine';
import { eligibleTileWords } from './wordBuilding';

function constructionForms(q: Question) {
  const equivalents = new Set(q.equivalents?.map((answer) => japanese(answer)));
  return [q.expected.filter((answer) => !equivalents.has(japanese(answer))), [...equivalents]];
}

/** Only unanswered future snapshots can change. Submitted/revealed prompts stay immutable. */
export async function refreshFutureQuestions() {
  await db.transaction('rw', db.tables, async () => {
    const words = (await libraryWords()).filter((w) => !w.archived);
    const byId = new Map(words.map((w) => [w.id, w]));
    const examples = await db.examples.toArray();
    const sessions = await db.sessions.where('status').equals('active').toArray();
    const practiced = new Set(
      sessions.length ? (await db.attempts.orderBy('vocabularyId').uniqueKeys()).map(String) : [],
    );
    for (const s of sessions) {
      if (protectedAnswers(s.config) || s.officialExam || s.config.mode === 'exam') continue;
      // Difficult-word practice over selected packs keeps their shared scope (D10).
      const selected = !s.guided && s.config.introducedOnly && !isPackPractice(s.config);
      const packId =
        s.guided?.packId ??
        (s.config.introducedOnly && !selected ? s.config.packIds[0] : undefined);
      const scope = selected ? s.config.packIds : packId ? [packId] : [];
      // Pending questions keep only words still in the session's packs (D38), also for
      // ordinary practice over selected packs, whose generation scope is the library.
      const membership = scope.length ? scope : s.config.packIds;
      const members = scope.length
        ? words.filter((word) => word.packIds.some((id) => scope.includes(id)))
        : words;
      const introduced = selected
        ? introducedInPacks(words, await db.packLearning.bulkGet(scope), scope)
        : packId
          ? introducedIds(await db.packLearning.get(packId))
          : undefined;
      const pool = s.guided
        ? words.filter(
            (w) =>
              // A word excluded from the pack (D38) is no longer a choice either.
              w.packIds.some((id) => membership.includes(id)) &&
              s.questions.some(
                (q) => q.targets.some((t) => t.id === w.id) || q.choices.some((c) => c.id === w.id),
              ),
          )
        : introduced
          ? members.filter((word) => introduced.has(word.id))
          : words;
      const available = scope.length ? availablePackExamples(examples, members, pool) : examples;
      const tileWords = scope.length ? pool : eligibleTileWords(pool, practiced);
      const questions = s.questions.flatMap((q, i) => {
        if (
          i < s.index ||
          (i === s.index &&
            (q.exercise === 'word-building' ||
              s.feedback ||
              s.mentalRevealedIds?.includes(q.id) ||
              s.resolved.length))
        )
          return [q];
        // A word that left the session's packs (D38 exclusion) leaves its pending questions.
        const inScope = (id: string) =>
          !membership.length ||
          !!byId.get(id)?.packIds.some((packId) => membership.includes(packId));
        const target = byId.get(q.targets[0].id);
        if (introduced && !introduced.has(q.targets[0].id)) return [];
        if (!target) return [];
        const authored = available.filter((e) => e.vocabularyIds.includes(target.id));
        // Matching must preserve its planned target identities/count and unambiguous round.
        if (q.exercise === 'matching') {
          const present = q.targets.flatMap((w) => byId.get(w.id) ?? []);
          // Excluded words leave the round; the remaining pairs keep their identities.
          const targets = present.filter((word) => inScope(word.id));
          const excluded = present.length - targets.length;
          if (
            present.length !== q.targets.length ||
            (excluded && targets.length < 2) ||
            registry.matching.generate(
              targets[0],
              targets,
              seeded(s.seed + i),
              s.config,
              targets.length,
            ).targets.length !== targets.length
          )
            return [];
          const kept = new Set(targets.map((w) => w.id));
          const support = q.matchingSupportIds?.filter((id) => kept.has(id));
          if (excluded && targets.every((w) => support?.includes(w.id))) return [];
          return [
            {
              ...q,
              targets,
              ...(q.matchingSupportIds ? { matchingSupportIds: support } : {}),
              choices: q.choices
                .filter((c) => !excluded || kept.has(c.id))
                .map((c) => ({
                  ...c,
                  label: byId.get(c.id)?.meanings.join(' / ') ?? c.label,
                })),
            },
          ];
        }
        if (!inScope(target.id)) return [];
        const config = {
          ...s.config,
          mentalDirection: q.recallDirection ?? s.config.mentalDirection,
        };
        const current = replacementExercise(q.exercise);
        const id = exerciseEligible(current, target, pool, config, authored)
          ? current
          : permittedExercises(config).find(
              (id) => id !== 'matching' && exerciseEligible(id, target, pool, config, authored),
            );
        if (!id) return [];
        const replacement = registry[id].generate(
          target,
          id === 'word-building' ? tileWords : pool,
          seeded(s.seed + i),
          config,
          1,
          authored,
          pool,
        );
        if (
          id === 'word-building' &&
          q.tiles &&
          JSON.stringify(constructionForms(replacement)) === JSON.stringify(constructionForms(q))
        ) {
          replacement.tiles = q.tiles;
          replacement.expected = q.expected;
        }
        return [
          {
            ...replacement,
            phase: q.phase,
            retryOf: q.retryOf,
            example: replacement.example ?? authored[0],
          },
        ];
      });
      await db.sessions.update(
        s.id,
        questions.length > s.index
          ? {
              questions,
              planned: plannedCount(questions),
              revision: (s.revision ?? 0) + 1,
            }
          : { status: 'abandoned', endedAt: now(), revision: (s.revision ?? 0) + 1 },
      );
    }
    await db.undoCheckpoints.clear(); // An explicit content edit is a conflicting operation.
  });
}
export async function savePracticeWord(word: Word, original?: Word) {
  await db.transaction('rw', db.tables, async () => {
    const current = await db.words.get(word.id);
    if (!current) throw new Error('This vocabulary entry was removed.');
    if (original && original.updatedAt !== current.updatedAt)
      throw new Error('This word changed elsewhere. Close and reopen the editor before saving.');
    const packIds = [...new Set([...current.packIds, ...word.packIds])];
    await recordPackUnlocks(packIds);
    await db.words.put({
      ...word,
      familiarity: current.familiarity,
      manuallyDifficult: current.manuallyDifficult,
      difficultyRecovery: current.difficultyRecovery,
      updatedAt: now(),
    });
    await recordPackUnlocks(packIds);
    await refreshFutureQuestions();
  });
}
