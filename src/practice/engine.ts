import { db } from '../db/database';
import {
  now,
  uid,
  japanese,
  configSchema,
  type Config,
  type Word,
  type Attempt,
  type Session,
  type Question,
  type Example,
  type ExerciseId,
} from '../domain/models';
import { groupAttempts, metricsByWord, wordMetrics, rate } from '../analytics/metrics';
import { registry, seeded } from './exercises';

export function selectPool(words: Word[], attempts: Attempt[], config: Config) {
  const metrics =
    config.selection === 'weak' || config.weakSkill
      ? metricsByWord(attempts)
      : new Map<string, ReturnType<typeof wordMetrics>>();
  const practiced =
    config.selection === 'unpracticed'
      ? new Set(attempts.map((a) => a.vocabularyId))
      : new Set<string>();
  const ids = config.wordIds ? new Set(config.wordIds) : undefined;
  return words.filter((w) => {
    if (
      w.archived ||
      (ids && !ids.has(w.id)) ||
      (config.packIds.length && !config.packIds.some((p) => w.packIds.includes(p)))
    )
      return false;
    const m = metrics.get(w.id);
    if (config.weakSkill && (rate(m?.bySkill[config.weakSkill] ?? []) ?? 0) >= 0.75) return false;
    return config.selection === 'unpracticed'
      ? !practiced.has(w.id)
      : config.selection === 'weak'
        ? !!m && m.errors >= 2 && (m.accuracy ?? 1) < 0.75
        : true;
  });
}
export interface GenerationEvidence {
  attempts?: Attempt[];
  examples?: Example[];
  answerWords?: Word[];
  covered?: string[];
}
export function adaptiveExercise(_w: Word, ids: ExerciseId[], config: Config, attempts: Attempt[]) {
  const m = wordMetrics(attempts);
  if (!attempts.length && ids.includes('introduction')) return 'introduction';
  const known = attempts.some((a) => a.known);
  const recognition = attempts.some(
    (a) => a.skill === 'recognition' && a.result === 'correct' && !a.equivalent,
  );
  const priorities: ExerciseId[] =
    config.objective === 'production'
      ? ['en-ja-type', 'sentence-completion', 'reading', 'ja-en-type', 'context-meaning']
      : config.objective === 'comprehension'
        ? ['ja-en-type', 'context-meaning', 'reading', 'sentence-completion', 'en-ja-type']
        : ['ja-en-type', 'en-ja-type', 'reading', 'context-meaning', 'sentence-completion'];
  if (
    !known &&
    !recognition &&
    !attempts.some((a) => a.result === 'correct' && !a.equivalent) &&
    ids.includes('ja-en-choice')
  )
    return 'ja-en-choice';
  const recall = priorities.filter((id) => ids.includes(id));
  // Prefer weak or untested dimensions; objective order breaks equal scores.
  recall.sort(
    (a, b) => (rate(m.bySkill[registry[a].skill]) ?? 0) - (rate(m.bySkill[registry[b].skill]) ?? 0),
  );
  return recall[0] ?? ids.find((id) => id !== 'introduction') ?? ids[0];
}
export function generateQuestions(
  pool: Word[],
  config: Config,
  seed: number,
  previous?: string,
  evidence: GenerationEvidence = {},
): Question[] {
  pool = [...new Map(pool.map((w) => [w.id, w])).values()];
  if (!pool.length)
    throw new Error(
      'No words match this selection. Try all vocabulary, another pack, or add some words.',
    );
  const rng = seeded(seed);
  const examples = evidence.examples ?? [];
  const examplesByWord = new Map<string, Example[]>();
  for (const example of examples)
    for (const id of example.vocabularyIds) {
      const entries = examplesByWord.get(id);
      if (entries) entries.push(example);
      else examplesByWord.set(id, [example]);
    }
  const groups = groupAttempts(evidence.attempts ?? []);
  const metrics = metricsByWord(evidence.attempts ?? []);
  const adaptive = config.adaptive && config.mode !== 'assessment';
  const requested: ExerciseId[] = (
    adaptive
      ? [
          ...new Set<ExerciseId>([
            ...config.exercises,
            'introduction',
            'ja-en-choice',
            'ja-en-type',
            'en-ja-type',
            'reading',
            'context-meaning',
            'sentence-completion',
          ]),
        ]
      : config.exercises
  ).filter(
    (id) =>
      !(
        config.mode === 'exam' &&
        config.feedbackMode === 'deferred' &&
        ['mental', 'introduction'].includes(id)
      ),
  );
  const assessment = config.mode === 'assessment';
  const eligible = new Map(
    pool.map((w) => [
      w.id,
      requested.filter(
        (id) =>
          (!assessment || !['mental', 'introduction'].includes(id)) &&
          registry[id].eligible(w, pool, examplesByWord.get(w.id) ?? []),
      ),
    ]),
  );
  const usable = pool.filter((w) => eligible.get(w.id)!.length);
  if (!usable.length)
    throw new Error(
      'This selection needs more eligible words. Matching and choice need two distinct, unambiguous entries; reading needs kanji; context needs authored sentences.',
    );
  if (
    !config.unlimited &&
    config.count === 1 &&
    requested.length === 1 &&
    requested[0] === 'matching'
  )
    throw new Error('Matching needs at least two planned targets.');
  let count = assessment
    ? Math.min(config.count, usable.length)
    : config.unlimited
      ? Math.max(12, config.count)
      : config.count;
  if (config.unlimited && (config.selection === 'weak' || config.selection === 'unpracticed'))
    count = Math.min(count, usable.length);
  let covered = new Set(evidence.covered ?? []);
  let queue: Word[] = [];
  const questions: Question[] = [];
  let total = 0;
  const introduced = new Set<string>();
  while (total < count) {
    if (!queue.length) {
      if (usable.every((w) => covered.has(w.id))) covered = new Set();
      queue = usable
        .filter((w) => !covered.has(w.id))
        .map((w) => {
          const m = metrics.get(w.id);
          const weight = config.selection === 'mixed' ? (m && m.errors >= 2 ? 3 : !m ? 2 : 1) : 1;
          return { w, priority: -Math.log(Math.max(Number.MIN_VALUE, rng())) / weight };
        })
        .sort((a, b) => a.priority - b.priority)
        .map((x) => x.w);
      if (queue.length > 1 && queue[0].id === previous) [queue[0], queue[1]] = [queue[1], queue[0]];
    }
    const w = queue.shift()!;
    let ids = eligible.get(w.id)!;
    if (introduced.has(w.id)) ids = ids.filter((id) => id !== 'introduction');
    if (count - total === 1) ids = ids.filter((id) => id !== 'matching');
    if (!ids.length)
      throw new Error(
        'This vocabulary selection needs an even question count or another exercise to avoid a one-pair matching round.',
      );
    let id = adaptive
      ? adaptiveExercise(w, ids, config, groups.get(w.id) ?? [])
      : ids[Math.floor(rng() * ids.length)];
    if (adaptive && questions.at(-1)?.targets[0].id === w.id && questions.at(-1)?.exercise === id) {
      const alternatives = ids.filter(
        (candidate) => candidate !== id && candidate !== 'introduction',
      );
      if (alternatives.length)
        id = adaptiveExercise(w, alternatives, config, groups.get(w.id) ?? []);
    }
    let limit = Math.min(6, count - total);
    if (id === 'matching' && count - total - limit === 1) limit--;
    const matchingPool = [w, ...queue];
    // A sole matching exercise may need a new coverage cycle to fill a meaningful round.
    if (id === 'matching' && matchingPool.length < 2 && !assessment)
      matchingPool.push(...usable.filter((x) => x.id !== w.id));
    const wordExamples = examplesByWord.get(w.id) ?? [];
    let q = registry[id].generate(
      w,
      id === 'matching'
        ? matchingPool
        : id === 'en-ja-type'
          ? (evidence.answerWords ?? pool)
          : pool,
      rng,
      config,
      limit,
      wordExamples,
    );
    if (id === 'matching' && q.targets.length < 2) {
      const fallback = ids.find((x) => x !== 'matching');
      if (fallback) {
        id = fallback;
        q = registry[id].generate(w, pool, rng, config, 1, wordExamples);
      } else if (!assessment) q = registry.matching.generate(w, pool, rng, config, limit, examples);
    }
    if (id === 'matching' && count - total - q.targets.length === 1 && requested.length === 1) {
      if (q.targets.length <= 2)
        throw new Error(
          'This vocabulary selection needs an even question count or another exercise.',
        );
      const removed = q.targets.pop()!;
      q.choices = q.choices.filter((c) => c.id !== removed.id);
    }
    if (id === 'matching' && q.targets.length < 2)
      throw new Error(
        'Matching needs at least two distinct unambiguous targets. Choose another exercise or an even question count.',
      );
    q.phase = id === 'introduction' ? 'introduction' : 'initial';
    if (id === 'introduction') introduced.add(w.id);
    if (!q.example && id !== 'matching') q.example = structuredClone(wordExamples[0]);
    questions.push(q);
    for (const target of q.targets) covered.add(target.id);
    const used = new Set(q.targets.map((t) => t.id));
    queue = queue.filter((t) => !used.has(t.id));
    total += q.targets.length;
    previous = q.targets.at(-1)?.id;
  }
  return questions;
}
export async function startSession(input: Config) {
  let config = configSchema.parse(input);
  if (config.mode === 'assessment')
    config = { ...config, adaptive: false, unlimited: false, maxRetries: 0, furigana: false };
  const [words, attempts, examples] = await Promise.all([
    db.words.toArray(),
    db.attempts.toArray(),
    db.examples.toArray(),
  ]);
  const pool = selectPool(words, attempts, config);
  const seed = Math.floor(Math.random() * 2 ** 31);
  const questions = generateQuestions(pool, config, seed, undefined, {
    attempts,
    examples,
    answerWords: words.filter((w) => !w.archived),
  });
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
    // A targeted session must not silently restrict future Quick Practice to its IDs.
    await db.settings.update('user', {
      config: { ...config, wordIds: undefined, weakSkill: undefined },
    });
  });
  return session;
}
export async function submitAnswer(
  sessionId: string,
  targetId: string,
  answer: string,
  options: {
    hint: boolean;
    durationMs: number;
    result?: 'skipped' | 'revealed';
    assessment?: Attempt['assessment'];
    known?: boolean;
  },
): Promise<Attempt | undefined> {
  return db.transaction('rw', [db.sessions, db.attempts], async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || s.status !== 'active' || s.feedback || s.resolved.includes(targetId)) return;
    const q = s.questions[s.index];
    const target = q.targets.find((t) => t.id === targetId);
    if (!target) return;
    const protectedAnswers =
      s.config.mode === 'assessment' ||
      (s.config.mode === 'exam' && s.config.feedbackMode === 'deferred');
    if ((options.result === 'revealed' || options.hint) && protectedAnswers) return;
    if (options.assessment && q.exercise !== 'mental') return;
    if (q.exercise === 'mental' && (!options.assessment || !s.mentalRevealedIds?.includes(q.id)))
      return;
    if (options.known && q.exercise !== 'introduction') return;
    const self = q.exercise === 'mental' || q.exercise === 'introduction';
    const correct = self ? false : registry[q.exercise].evaluate(q, answer, target);
    const earlier = await db.attempts
      .where('[sessionId+questionId+vocabularyId]')
      .equals([sessionId, q.id, targetId])
      .count();
    const corrective = q.phase === 'corrective' || earlier > 0;
    const equivalent =
      !!correct &&
      !!q.equivalents?.some((e) => japanese(e, q.acceptKana) === japanese(answer, q.acceptKana));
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
      result: self ? 'revealed' : (options.result ?? (correct ? 'correct' : 'incorrect')),
      automaticResult: self || options.result ? undefined : correct ? 'correct' : 'incorrect',
      hint: options.hint || s.hintedQuestionIds.includes(q.id),
      reveal: self || options.result === 'revealed',
      durationMs: Math.max(0, options.durationMs),
      timestamp: now(),
      phase: q.phase === 'introduction' ? 'introduction' : corrective ? 'corrective' : 'initial',
      assessment: options.assessment,
      known: options.known,
      equivalent,
      ...(q.choices.length && !correct && !options.result ? { distractorId: answer } : {}),
    };
    await db.attempts.add(attempt);
    const resolved =
      q.exercise !== 'matching' ||
      correct ||
      options.result ||
      (s.config.mode !== 'practice' && s.config.mode !== undefined)
        ? [...s.resolved, targetId]
        : s.resolved;
    let questions = s.questions;
    if (
      q.exercise === 'introduction' &&
      s.config.adaptive &&
      (!s.config.mode || s.config.mode === 'practice')
    ) {
      const position = s.index + (s.config.retryGap ?? 3) + 1;
      if (
        position < questions.length &&
        !questions.some((x) => x.phase === 'corrective' && x.targets[0].id === targetId)
      ) {
        const pool = [
          ...new Map(s.questions.flatMap((x) => x.targets).map((w) => [w.id, w])).values(),
        ];
        const id =
          options.known || !registry['ja-en-choice'].eligible(target, pool)
            ? s.config.objective === 'production'
              ? 'en-ja-type'
              : 'ja-en-type'
            : 'ja-en-choice';
        const followup = registry[id].generate(target, pool, seeded(s.seed + s.index), s.config, 1);
        followup.example = structuredClone(q.example);
        followup.phase = 'corrective';
        followup.retryOf = q.id;
        questions = [...questions.slice(0, position), followup, ...questions.slice(position)];
      }
    }
    const retryable = s.config.mode === 'practice' || !s.config.mode;
    if (
      retryable &&
      q.exercise !== 'matching' &&
      q.exercise !== 'introduction' &&
      (attempt.result === 'incorrect' ||
        attempt.result === 'revealed' ||
        attempt.assessment === 'partial' ||
        attempt.assessment === 'did-not-know') &&
      (s.config.maxRetries ?? 0) > 0
    ) {
      const priorRetries = questions.filter(
        (x) => x.phase === 'corrective' && x.targets[0].id === targetId,
      ).length;
      const gap = s.config.retryGap ?? 3;
      const position = s.index + gap + 1;
      // Do not pad a short session with fabricated questions or immediate retries.
      if (priorRetries < (s.config.maxRetries ?? 0) && position < questions.length) {
        const retry = {
          ...structuredClone(q),
          id: uid(),
          phase: 'corrective' as const,
          retryOf: q.id,
        };
        questions = [...questions.slice(0, position), retry, ...questions.slice(position)];
      }
    }
    await db.sessions.update(s.id, {
      resolved,
      feedback: attempt,
      questions,
      planned: questions.reduce((n, x) => n + x.targets.length, 0),
    });
    return attempt;
  });
}
export async function advance(sessionId: string) {
  return db.transaction('rw', [db.sessions, db.words, db.attempts, db.examples], async () => {
    const s = await db.sessions.get(sessionId);
    if (!s || s.status !== 'active' || !s.feedback) return;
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
      const [words, attempts, examples] = await Promise.all([
        db.words.toArray(),
        db.attempts.toArray(),
        db.examples.toArray(),
      ]);
      const pool = selectPool(words, attempts, s.config);
      if (!pool.length) {
        await finishSession(s.id);
        return;
      }
      const usableIds = new Set(pool.map((w) => w.id));
      // Only carry the unfinished coverage cycle into the next batch.
      const covered = new Set<string>();
      for (const question of s.questions)
        if (question.phase !== 'corrective')
          for (const w of question.targets) {
            if (!usableIds.has(w.id)) continue;
            if (covered.size === usableIds.size) covered.clear();
            covered.add(w.id);
          }
      try {
        const next = generateQuestions(
          pool,
          s.config,
          s.seed + s.questions.length,
          q.targets.at(-1)?.id,
          {
            attempts,
            examples,
            covered: [...covered],
            answerWords: words.filter((w) => !w.archived),
          },
        );
        await db.sessions.update(s.id, {
          questions: [...s.questions, ...next],
          planned: s.planned + next.reduce((n, x) => n + x.targets.length, 0),
          index: s.index + 1,
          resolved: [],
          feedback: undefined,
        });
      } catch (error) {
        if (error instanceof Error && /eligible|matching|one-pair/i.test(error.message))
          await finishSession(s.id);
        else throw error;
      }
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
    if (alternative?.trim() && a.exercise === 'ja-en-type') {
      const w = await db.words.get(a.vocabularyId);
      if (w)
        await db.words.update(w.id, {
          meanings: [...new Set([...w.meanings, alternative.trim()])],
          updatedAt: now(),
        });
    }
  });
}
