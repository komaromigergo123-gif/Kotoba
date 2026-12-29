import { db } from '../db/database';
import { japanese, type Session, type Question, type Word } from '../domain/models';
import { currentExercises, registry, seeded } from './exercises';
import { eligibleTileWords, wordTiles } from './wordBuilding';
import { canUndo, sealSession, undoAllowed, undoScope } from './undo';

function replaceLegacyQuestion(
  q: Question,
  rng: ReturnType<typeof seeded>,
  tileWords: Word[],
  writtenForms: ReadonlySet<string>,
  config: Session['config'],
) {
  const target = q.targets[0];
  if (q.exercise !== 'en-ja-type') {
    const exercise = q.exercise === 'context-meaning' ? 'ja-en-type' : 'mental';
    const replacement = registry[exercise].generate(
      target,
      [target],
      rng,
      { ...config, mentalDirection: 'meaning', preferredRecallDirections: undefined },
      1,
    );
    return { ...replacement, example: q.example, id: q.id, phase: q.phase, retryOf: q.retryOf };
  }
  const authored = [target.japanese, ...target.acceptedJapanese].filter((answer) =>
    japanese(answer),
  );
  const alternatives = q.equivalents?.filter(
    (answer) => !q.acceptKana || writtenForms.has(japanese(answer)),
  );
  const expected = [...new Set([...authored, ...(alternatives ?? [])])];
  return {
    ...q,
    exercise: 'word-building' as const,
    skill: 'construction' as const,
    expected,
    equivalents: alternatives,
    acceptKana: false,
    tiles: wordTiles(expected, tileWords, rng),
  };
}

const firstUnanswered = (s: Session) => s.index + Number(!!s.feedback || !!s.resolved.length);

function retired(q: Question) {
  return (
    q.exercise === 'en-ja-type' ||
    q.exercise === 'context-meaning' ||
    (q.exercise === 'mental' && !!q.recallDirection && q.recallDirection !== 'meaning')
  );
}
export function hasLegacyPracticeQuestions(s: Session) {
  return (
    s.status === 'active' &&
    !s.officialExam &&
    undoAllowed(s) &&
    s.questions.some((q, index) => index >= firstUnanswered(s) && retired(q))
  );
}

/** Repair local, restored and synchronized ordinary sessions at the same resume boundary. */
export async function resumeLegacyPractice(id: string) {
  await db.transaction('rw', db.library, async () => {
    const s = await db.sessions.get(id);
    if (!s || !hasLegacyPracticeQuestions(s)) return;
    const checkpoint = await db.undoCheckpoints.get(undoScope(s));
    const preserveUndo = checkpoint?.session?.id === id && (await canUndo(checkpoint));
    const pool = [...new Map(s.questions.flatMap((q) => q.targets).map((w) => [w.id, w])).values()];
    const practiced = new Set(
      (
        await db.attempts
          .where('vocabularyId')
          .anyOf(pool.map((w) => w.id))
          .uniqueKeys()
      ).map(String),
    );
    const tileWords = eligibleTileWords(pool, practiced);
    const start = firstUnanswered(s);
    const needsAuthoredForms = s.questions
      .slice(start)
      .some((q) => q.exercise === 'en-ja-type' && q.acceptKana && q.equivalents?.length);
    const writtenForms = new Set(
      needsAuthoredForms
        ? (await db.words.toArray()).flatMap((word) =>
            [word.japanese, ...word.acceptedJapanese].map((answer) => japanese(answer)),
          )
        : [],
    );
    await db.sessions.update(id, {
      config: currentExercises(s.config),
      questions: s.questions.map((q, index) =>
        index >= start && retired(q)
          ? replaceLegacyQuestion(q, seeded(s.seed + index), tileWords, writtenForms, s.config)
          : q,
      ),
      revision: (s.revision ?? 0) + 1,
    });
    if (preserveUndo) await sealSession(s);
  });
}
