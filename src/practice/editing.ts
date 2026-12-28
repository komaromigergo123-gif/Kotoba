import { englishPrompt } from './exerciseMode';
import { availablePackExamples, introducedInPacks, recordPackUnlocks } from '../guided/progression';
import { isPackPractice } from '../progression/skills';
import { introducedIds } from '../guided/policy';
import { db } from '../db/database';
import { canBuild } from '../domain/characters';
import { sameRecord } from '../domain/sameRecord';
import {
  english,
  isolatedSessionId,
  japanese,
  now,
  plannedCount,
  type Example,
  type Question,
  type Session,
  type Word,
} from '../domain/models';
import { distractors, registry, replacementExercise, seeded } from './exercises';
import { sentenceOptions } from './sentenceChoices';
import { protectedAnswers } from './readings';
import { contextKey } from './contextRotation';
import { permittedExercises } from './policy';
import { advanceSaved, exerciseEligible, libraryWords } from './engine';
import { eligibleTileWords } from './wordBuilding';

const wordContent = (word: Word) =>
  JSON.stringify([
    word.japanese,
    word.reading,
    word.readings,
    word.meanings,
    word.meaningDetails ?? [],
    word.acceptedJapanese,
  ]);
const sameSet = (a: string[] = [], b: string[] = []) =>
  a.length === b.length && a.every((value) => b.includes(value));

/** What sentence choices are drawn from while an active session is refreshed. */
interface ChoiceScope {
  words: Word[];
  answers: Word[];
  examples: Example[];
}

/** Options still valid keep their places; a lost one is replaced in place, or left out. */
function refreshedChoices(
  q: Question,
  fresh: Question,
  target: Word,
  byId: Map<string, Word>,
  choices: ChoiceScope,
) {
  const correct = fresh.choices.find((choice) => choice.id === target.id)!;
  if (q.exercise === 'sentence-choice') {
    // Options that are still right to offer keep their places, also when a new draw of automatic
    // choices would have picked others.
    const wrong = [
      ...sentenceOptions(target, fresh.example!, choices.words, choices.answers, choices.examples),
      ...fresh.choices.filter((choice) => choice.id !== target.id),
    ];
    const labels = new Set(q.choices.map((choice) => choice.label));
    const spare = fresh.choices.filter(
      (choice) => choice.id !== target.id && !labels.has(choice.label),
    );
    return [
      ...q.choices.flatMap((choice) =>
        choice.id === target.id
          ? [choice.label === correct.label ? choice : correct]
          : (wrong.find((other) => other.label === choice.label && other.id === choice.id) ??
            wrong.find((other) => other.label === choice.label) ??
            spare.shift() ??
            []),
      ),
      ...spare,
    ].slice(0, Math.max(q.choices.length, fresh.choices.length));
  }
  const reverse = q.exercise === 'en-ja-choice';
  const options: Word[] = [target];
  const fits = (word?: Word): word is Word =>
    !!word &&
    options.every((option) => option.id !== word.id) &&
    distractors(word, options, reverse).length === options.length;
  const kept = new Map<string, Word>();
  for (const choice of q.choices) {
    const word = byId.get(choice.id);
    if (choice.id === target.id || !fits(word)) continue;
    options.push(word);
    kept.set(choice.id, word);
  }
  const spare = fresh.choices.flatMap((choice) => byId.get(choice.id) ?? []);
  return q.choices.flatMap((choice) => {
    let word = choice.id === target.id ? target : kept.get(choice.id);
    if (!word) {
      word = spare.find((candidate) => fits(candidate));
      if (!word) return [];
      options.push(word);
    }
    const label = reverse ? word.japanese : word.meanings[0];
    if (
      word.id === choice.id &&
      label === choice.label &&
      (!reverse || word.reading === choice.reading)
    )
      return [choice];
    return [{ id: word.id, label, ...(reverse ? { reading: word.reading } : {}) }];
  });
}

/**
 * An unanswered question with the current vocabulary (v0.17.0, owner decision 33A). It keeps its
 * identity, so help already used and the answer being typed stay with it, and everything an edit
 * does not touch (option order, tiles, the chosen sentence) stays as it was planned.
 */
function refreshedQuestion(
  q: Question,
  fresh: Question,
  target: Word,
  byId: Map<string, Word>,
  choices: ChoiceScope,
) {
  const next: Question = {
    ...fresh,
    id: q.id,
    phase: q.phase,
    retryOf: q.retryOf,
    acceptKana: q.acceptKana,
  };
  if (fresh.exercise !== q.exercise) return next;
  next.contextualVariant = q.contextualVariant;
  if (q.choices.length) next.choices = refreshedChoices(q, fresh, target, byId, choices);
  const written = japanese(target.japanese);
  if (q.tiles && (canBuild(q.tiles, written) || !written)) {
    const answers = [...new Set([...fresh.expected, ...(fresh.equivalents ?? [])])].filter(
      (answer) => canBuild(q.tiles!, japanese(answer)),
    );
    if (answers.length) {
      next.tiles = q.tiles;
      next.expected = answers;
    }
  }
  if (sameSet(q.expected, next.expected)) next.expected = q.expected;
  if (sameSet(q.equivalents, next.equivalents)) next.equivalents = q.equivalents;
  if (sameSet(q.otherMeanings, next.otherMeanings)) next.otherMeanings = q.otherMeanings;
  return next;
}

/**
 * Bring the unanswered questions of active sessions up to date with the vocabulary, the current
 * one included. Submitted and revealed prompts stay immutable. A word that left the session's
 * packs (D38) or the library leaves its unanswered questions at once, without a score, also while
 * it is shown.
 */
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
      // Accepted and other meanings come from the same words as when the session was planned.
      const answerWords = introduced ? members.filter((word) => introduced.has(word.id)) : words;
      const pool = s.guided
        ? words.filter(
            (w) =>
              // A word excluded from the pack (D38) is no longer a choice either.
              w.packIds.some((id) => membership.includes(id)) &&
              s.questions.some(
                (q) => q.targets.some((t) => t.id === w.id) || q.choices.some((c) => c.id === w.id),
              ),
          )
        : answerWords;
      const poolById = new Map(pool.map((word) => [word.id, word]));
      const available = scope.length ? availablePackExamples(examples, members, pool) : examples;
      const tileWords = scope.length ? pool : eligibleTileWords(pool, practiced);
      // Sentence choices keep to the packs the session practices.
      const choices: ChoiceScope = {
        words: membership.length
          ? answerWords.filter((word) => word.packIds.some((id) => membership.includes(id)))
          : answerWords,
        answers: answerWords,
        examples: available,
      };
      const inScope = (id: string) =>
        !membership.length || !!byId.get(id)?.packIds.some((packId) => membership.includes(packId));

      /** The word's question with an exercise it can use now, or none. */
      const generate = (q: Question, i: number, target: Word): Question | undefined => {
        const authored = available.filter(
          (e) =>
            e.vocabularyIds.includes(target.id) &&
            // A meaning in its sentence is only asked again in a sentence of the same sense (D49).
            (q.exercise !== 'context-meaning' ||
              !isolatedSessionId(s.id) ||
              (!!q.example && contextKey(e) === contextKey(q.example))),
        );
        const own = authored.filter((e) => e.id === q.example?.id);
        const isolated = isolatedSessionId(s.id) || undefined;
        const config = {
          ...s.config,
          // An older client may have dropped the flag; the session ID keeps it (D10).
          isolated,
          mentalDirection: q.recallDirection ?? s.config.mentalDirection,
        };
        const current = replacementExercise(q.exercise);
        const eligible = (id: Question['exercise'], entries = authored) =>
          exerciseEligible(
            id,
            target,
            id === 'sentence-choice' ? choices.words : pool,
            config,
            entries,
          );
        const id =
          q.exercise !== 'matching' && eligible(current)
            ? current
            : permittedExercises(config).find(
                (id) =>
                  id !== 'matching' &&
                  // A recovery question is only replaced by one that tests the same skill.
                  (s.recovery !== 'targeted' ||
                    (id !== 'mental' && registry[id].skill === registry[current].skill)) &&
                  eligible(id),
              );
        if (!id) return undefined;
        // The sentence and the sense that were planned stay while they still exist.
        const sentences = own.length && eligible(id, own) ? own : authored;
        // Word building keeps the meaning it was planned for, also when it is not the first (D49).
        const meaning =
          englishPrompt(q) && q.exercise === id
            ? (target.meaningDetails?.find((d) => d.id === q.meaningId)?.meaning ??
              target.meanings.find((item) => english(item) === english(q.prompt)))
            : undefined;
        const create = (seed: number) =>
          registry[id].generate(
            meaning ? { ...target, meanings: [meaning] } : target,
            id === 'word-building' ? tileWords : id === 'sentence-choice' ? choices.words : pool,
            seeded(seed),
            config,
            1,
            englishPrompt(q) ? [...own, ...authored.filter((e) => !own.includes(e))] : sentences,
            answerWords,
            available,
          );
        let fresh = create(s.seed + i);
        for (let n = 1; n <= 12 && id === q.exercise && fresh.prompt !== q.prompt; n++) {
          const other = create(s.seed + i + n * 7919);
          if (other.prompt === q.prompt) fresh = other;
        }
        if (meaning) {
          fresh.targets = [structuredClone(target)];
          if (
            target.meanings.length > 1 &&
            !fresh.example?.meaningId &&
            !fresh.example?.contextMeanings?.length
          )
            fresh.example = undefined;
        }
        if (!englishPrompt(fresh)) fresh.example ??= structuredClone(own[0] ?? authored[0]);
        const next = refreshedQuestion(q, fresh, target, poolById, choices);
        // An untouched question stays the very same record.
        return sameRecord(q, next) ? q : next;
      };

      const refreshBoard = (q: Question, i: number): Question[] => {
        // Pairs already matched stay as they were answered.
        const resolved = new Set(i === s.index ? s.resolved : []);
        const targets = q.targets.flatMap((snapshot) => {
          if (resolved.has(snapshot.id)) return [snapshot];
          const word = byId.get(snapshot.id);
          return word && inScope(word.id) && (!introduced || introduced.has(word.id)) ? [word] : [];
        });
        const lost = q.targets.length - targets.length;
        const unambiguous = (list: Word[]) =>
          list.length < 2 ||
          registry.matching.generate(list[0], list, seeded(s.seed + i), s.config, list.length)
            .targets.length === list.length;
        const board = (list: Word[]): Question[] => {
          const kept = new Map(list.map((word) => [word.id, word]));
          const support = q.matchingSupportIds?.filter((id) => kept.has(id));
          if (lost && !resolved.size && list.every((word) => support?.includes(word.id))) return [];
          return [
            {
              ...q,
              targets: list,
              ...(q.matchingSupportIds ? { matchingSupportIds: support } : {}),
              choices: q.choices
                .filter((choice) => kept.has(choice.id))
                .map((choice) => {
                  const planned = q.targets.find((word) => word.id === choice.id)!;
                  const label = kept.get(choice.id)!.meanings[0];
                  return resolved.has(choice.id) || label === planned.meanings[0]
                    ? choice
                    : { ...choice, label };
                }),
            },
          ];
        };
        if (resolved.size) {
          // A started board only loses pairs: those excluded, or edited into an ambiguous pair.
          const changed = (word: Word) =>
            !resolved.has(word.id) &&
            wordContent(word) !== wordContent(q.targets.find(({ id }) => id === word.id)!);
          return board(unambiguous(targets) ? targets : targets.filter((word) => !changed(word)));
        }
        if (targets.length < 2) {
          // One word is not a round: it gets another of the session's exercises.
          const [word] = targets;
          const other =
            word && !q.matchingSupportIds?.includes(word.id) ? generate(q, i, word) : undefined;
          return other ? [other] : [];
        }
        return unambiguous(targets) ? board(targets) : [];
      };

      let currentKept = true;
      const questions = s.questions.flatMap((q, i) => {
        const current = i === s.index;
        if (i < s.index) return [q];
        if (q.exercise === 'matching') {
          const board = refreshBoard(q, i);
          if (current) currentKept = !!board.length;
          return board;
        }
        if (current && s.feedback) return [q];
        const target = byId.get(q.targets[0].id);
        const next =
          !target || !inScope(target.id) || (introduced && !introduced.has(target.id))
            ? undefined
            : current && s.mentalRevealedIds?.includes(q.id)
              ? q
              : generate(q, i, target);
        if (current) currentKept = !!next;
        return next ? [next] : [];
      });
      if (sameRecord(questions, s.questions)) continue;
      const next: Session = {
        ...s,
        questions,
        planned: plannedCount(questions),
        revision: (s.revision ?? 0) + 1,
        // The question that takes a removed one's place starts unanswered.
        ...(currentKept
          ? {}
          : { resolved: [], matchingChosenIds: [], matchingResults: {}, feedback: undefined }),
      };
      const board = questions[s.index];
      if (
        currentKept &&
        board?.exercise === 'matching' &&
        !s.feedback &&
        s.resolved.length &&
        board.targets.every(({ id }) => s.resolved.includes(id))
      )
        // Its last open pair was excluded: the board is complete and waits for Continue.
        next.feedback = (
          await db.attempts
            .where('[sessionId+questionId+vocabularyId]')
            .equals([s.id, board.id, s.resolved.at(-1)!])
            .sortBy('timestamp')
        ).at(-1);
      if (questions.length > s.index) {
        await db.sessions.put(next);
        continue;
      }
      if (!questions.length || !(await db.attempts.where('sessionId').equals(s.id).count())) {
        await db.sessions.put({ ...next, status: 'abandoned', endedAt: now() });
        continue;
      }
      // The last question left: the session continues with its next batch or shows its results.
      const last = questions.length - 1;
      const settled: Session = {
        ...next,
        index: last,
        resolved: questions[last].targets.map(({ id }) => id),
      };
      await db.sessions.put(settled);
      await advanceSaved(settled);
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
