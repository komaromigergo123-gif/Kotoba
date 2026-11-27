import { db } from '../db/database';
import {
  now,
  uid,
  type Config,
  type Word,
  type Attempt,
  type Session,
  type Question,
} from '../domain/models';
import { wordMetrics } from '../analytics/metrics';
import { registry, seeded, shuffle } from './exercises';
export function selectPool(words: Word[], attempts: Attempt[], config: Config) {
  return words
    .filter(
      (w) =>
        !w.archived &&
        (!config.wordIds || config.wordIds.includes(w.id)) &&
        (!config.packIds.length || config.packIds.some((p) => w.packIds.includes(p))),
    )
    .filter((w) => {
      const m = wordMetrics(attempts.filter((a) => a.vocabularyId === w.id));
      return config.selection === 'unpracticed'
        ? m.count === 0
        : config.selection === 'weak'
          ? m.errors >= 2 && (m.accuracy ?? 1) < 0.75
          : true;
    });
}
export function generateQuestions(
  pool: Word[],
  config: Config,
  seed: number,
  previous?: string,
): Question[] {
  if (!pool.length)
    throw new Error(
      'No words match this selection. Try all vocabulary, another pack, or add some words.',
    );
  if (
    !config.unlimited &&
    config.count === 1 &&
    config.exercises.length === 1 &&
    config.exercises[0] === 'matching'
  )
    throw new Error('Matching needs at least two planned targets. Choose two or more questions.');
  const rng = seeded(seed);
  const supported = config.exercises.filter((id) =>
    pool.some((w) => registry[id].eligible(w, pool)),
  );
  const unavailable = config.exercises.filter((id) => !supported.includes(id));
  if (unavailable.length)
    throw new Error(
      `${unavailable.map((id) => registry[id].name).join(', ')} needs more eligible words. Matching and choice need two distinct, unambiguous entries; reading needs kanji. Adjust the exercises or vocabulary selection.`,
    );
  const questions: Question[] = [];
  let total = 0;
  const count = config.unlimited ? Math.max(12, config.count) : config.count;
  let last = previous;
  while (total < count) {
    let id = supported[Math.floor(rng() * supported.length)];
    if (count - total === 1 && id === 'matching') {
      const other = supported.filter((e) => e !== 'matching');
      if (other.length) id = other[Math.floor(rng() * other.length)];
    }
    const eligible = shuffle(
      pool.filter((w) => registry[id].eligible(w, pool)),
      rng,
    );
    const target = eligible.find((w) => w.id !== last) ?? eligible[0];
    const q = registry[id].generate(
      target,
      pool,
      rng,
      config,
      id === 'matching' && count - total === 7 ? 5 : count - total,
    );
    if (id === 'matching' && supported.length === 1 && count - total - q.targets.length === 1) {
      if (q.targets.length <= 2)
        throw new Error(
          'This vocabulary selection cannot fill the question count with meaningful matching rounds. Choose an even question count or include another exercise.',
        );
      const removed = q.targets.pop()!;
      q.choices = q.choices.filter((c) => c.id !== removed.id);
    }
    if (id === 'matching' && q.targets.length < 2)
      throw new Error(
        'Matching needs at least two distinct written forms with non-overlapping meanings.',
      );
    questions.push(q);
    total += q.targets.length;
    last = q.targets.at(-1)?.id;
  }
  return questions;
}
export async function startSession(config: Config) {
  const [words, attempts] = await Promise.all([db.words.toArray(), db.attempts.toArray()]);
  let pool = selectPool(words, attempts, config);
  if (config.selection === 'mixed') {
    pool = pool.flatMap((w) => {
      const m = wordMetrics(attempts.filter((a) => a.vocabularyId === w.id));
      return Array.from({ length: m.errors >= 2 ? 3 : m.count === 0 ? 2 : 1 }, () => w);
    });
  }
  const seed = Math.floor(Math.random() * 2 ** 31);
  const questions = generateQuestions(pool, config, seed);
  const session: Session = {
    id: uid(),
    config,
    seed,
    startedAt: now(),
    status: 'active',
    questions,
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    planned: questions.reduce((n, q) => n + q.targets.length, 0),
  };
  await db.transaction('rw', [db.sessions, db.settings], async () => {
    if (await db.sessions.where('status').equals('active').count())
      throw new Error('Resume or abandon the interrupted session before starting a new one.');
    await db.sessions.add(session);
    await db.settings.update('user', { config });
  });
  return session;
}
export async function submitAnswer(
  sessionId: string,
  targetId: string,
  answer: string,
  options: { hint: boolean; durationMs: number; result?: 'skipped' | 'revealed' },
): Promise<Attempt | undefined> {
  return db.transaction('rw', [db.sessions, db.attempts], async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || s.status !== 'active' || s.feedback || s.resolved.includes(targetId)) return;
    const q = s.questions[s.index];
    const target = q.targets.find((t) => t.id === targetId);
    if (!target) return;
    const correct = registry[q.exercise].evaluate(q, answer, target);
    const attempt: Attempt = {
      id: uid(),
      sessionId,
      vocabularyId: targetId,
      questionId: q.id,
      exercise: q.exercise,
      variant: q.exercise,
      skill: q.skill,
      prompt: q.exercise === 'matching' ? target.japanese : q.prompt,
      expected: q.exercise === 'matching' ? target.meanings : q.expected,
      answer: q.choices.find((c) => c.id === answer)?.label ?? answer,
      result: options.result ?? (correct ? 'correct' : 'incorrect'),
      automaticResult: options.result ? undefined : correct ? 'correct' : 'incorrect',
      hint: options.hint || s.hintedQuestionIds.includes(q.id),
      reveal: options.result === 'revealed',
      durationMs: Math.max(0, options.durationMs),
      timestamp: now(),
      ...(q.choices.length && !correct ? { distractorId: answer } : {}),
    };
    await db.attempts.add(attempt);
    const resolved =
      q.exercise !== 'matching' || correct || options.result
        ? [...s.resolved, targetId]
        : s.resolved;
    await db.sessions.update(s.id, { resolved, feedback: attempt });
    return attempt;
  });
}
export async function advance(sessionId: string) {
  return db.transaction('rw', [db.sessions, db.words, db.attempts], async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || !s.feedback) return;
    const q = s.questions[s.index];
    if (s.resolved.length < q.targets.length) {
      await db.sessions.update(s.id, { feedback: undefined });
      return;
    }
    if (s.index + 1 < s.questions.length) {
      await db.sessions.update(s.id, { index: s.index + 1, resolved: [], feedback: undefined });
      return;
    }
    if (s.config.unlimited) {
      const pool = selectPool(await db.words.toArray(), await db.attempts.toArray(), s.config);
      const next = generateQuestions(
        pool,
        s.config,
        s.seed + s.questions.length,
        q.targets.at(-1)?.id,
      );
      await db.sessions.update(s.id, {
        questions: [...s.questions, ...next],
        planned: s.planned + next.reduce((n, x) => n + x.targets.length, 0),
        index: s.index + 1,
        resolved: [],
        feedback: undefined,
      });
    } else await finishSession(s.id);
  });
}
export async function finishSession(id: string, status: 'completed' | 'abandoned' = 'completed') {
  await db.sessions.update(id, { status, endedAt: now() });
}
export async function acceptManually(sessionId: string, alternative?: string) {
  await db.transaction('rw', [db.sessions, db.attempts, db.words], async () => {
    const s = await db.sessions.get(sessionId);
    const a = s?.feedback;
    if (!s || !a || a.result !== 'incorrect') return;
    const updated = { ...a, result: 'manual' as const };
    await db.attempts.put(updated);
    await db.sessions.update(s.id, { feedback: updated });
    if (alternative) {
      const w = await db.words.get(a.vocabularyId);
      if (w)
        await db.words.update(w.id, {
          meanings: [...new Set([...w.meanings, alternative.trim()])],
          updatedAt: now(),
        });
    }
  });
}
