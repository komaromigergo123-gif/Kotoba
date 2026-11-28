import {
  english,
  japanese,
  uid,
  type Word,
  type Question,
  type ExerciseId,
  type Skill,
  type Config,
  type Example,
} from '../domain/models';
export type Random = () => number;
export function seeded(seed: number): Random {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle<T>(items: T[], rng: Random) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export const overlaps = (a: Word, b: Word) =>
  a.meanings.some((m) => b.meanings.some((n) => english(m) === english(n)));
export function distractors(target: Word, words: Word[], reverse = false) {
  return words
    .filter(
      (w) =>
        w.id !== target.id &&
        !overlaps(target, w) &&
        (!reverse || japanese(w.japanese) !== japanese(target.japanese)),
    )
    .sort(
      (a, b) =>
        Number(b.partOfSpeech === target.partOfSpeech) -
        Number(a.partOfSpeech === target.partOfSpeech),
    );
}
export interface Exercise {
  id: ExerciseId;
  name: string;
  description: string;
  skill: Skill;
  symbol: string;
  eligible: (w: Word, pool: Word[], examples?: Example[]) => boolean;
  generate: (
    w: Word,
    pool: Word[],
    rng: Random,
    config: Config,
    limit: number,
    examples?: Example[],
  ) => Question;
  evaluate: (q: Question, answer: string, target?: Word) => boolean;
  render: 'matching' | 'choice' | 'typing' | 'mental' | 'introduction';
}
function create(
  id: ExerciseId,
  name: string,
  description: string,
  skill: Skill,
  symbol: string,
  render: Exercise['render'],
): Exercise {
  return {
    id,
    name,
    description,
    skill,
    symbol,
    render,
    eligible: (w, pool) =>
      id === 'reading'
        ? /\p{Script=Han}/u.test(w.japanese) &&
          japanese(w.japanese, true) !== japanese(w.reading, true)
        : render === 'matching' || render === 'choice'
          ? pool.some(
              (other) =>
                other.id !== w.id &&
                !overlaps(w, other) &&
                ((id !== 'en-ja-choice' && id !== 'matching') ||
                  japanese(w.japanese) !== japanese(other.japanese)),
            )
          : true,
    generate: (w, pool, rng, config, limit, examples = []) => {
      let targets = [w];
      let choices: Question['choices'] = [];
      let prompt = w.japanese;
      let expected = w.meanings;
      if (id === 'matching') {
        for (const other of shuffle(pool, rng)) {
          if (targets.length >= Math.min(6, limit)) break;
          if (
            targets.every(
              (t) =>
                t.id !== other.id &&
                !overlaps(t, other) &&
                japanese(t.japanese) !== japanese(other.japanese),
            )
          )
            targets.push(other);
        }
        choices = shuffle(targets, rng).map((t) => ({ id: t.id, label: t.meanings[0] }));
        prompt = 'Match each Japanese word to its meaning';
      }
      if (render === 'choice') {
        const reverse = id === 'en-ja-choice';
        const possible = shuffle(distractors(w, pool, reverse), rng);
        const similar = possible.filter(
          (x) => x.partOfSpeech === w.partOfSpeech || x.tags.some((t) => w.tags.includes(t)),
        );
        const candidates = [...similar, ...possible.filter((x) => !similar.includes(x))];
        const options = [w];
        for (const c of candidates) {
          if (options.length === 4) break;
          if (
            options.every(
              (t) => !overlaps(t, c) && (!reverse || japanese(t.japanese) !== japanese(c.japanese)),
            )
          )
            options.push(c);
        }
        choices = shuffle(options, rng).map((t) => ({
          id: t.id,
          label: reverse ? t.japanese : t.meanings[0],
        }));
        if (reverse) {
          prompt = w.meanings[0];
          expected = [w.japanese];
        }
      }
      const mentalDirection = config.mentalDirection ?? 'meaning';
      if (id === 'en-ja-type' || (id === 'mental' && mentalDirection === 'production')) {
        prompt = w.meanings[0];
        expected = [
          w.japanese,
          ...w.acceptedJapanese,
          ...(config.acceptKana ? [w.reading, ...w.readings] : []),
        ];
        // Same authored definition may legitimately name another entry. Accept it,
        // but record equivalent responses separately from evidence for this target.
        const equivalents = pool
          .filter(
            (other) =>
              other.id !== w.id && other.meanings.some((m) => english(m) === english(prompt)),
          )
          .flatMap((other) => [
            other.japanese,
            ...other.acceptedJapanese,
            ...(config.acceptKana ? [other.reading, ...other.readings] : []),
          ]);
        const example = examples.find(
          (e) => e.targetVocabularyId === w.id && e.contextMeanings?.length,
        );
        return {
          id: uid(),
          exercise: id,
          skill: id === 'mental' ? 'production' : skill,
          recallDirection: id === 'mental' ? 'production' : undefined,
          targets: [structuredClone(w)],
          choices,
          prompt,
          expected: [...new Set([...expected, ...equivalents])],
          acceptKana: config.acceptKana,
          equivalents: equivalents.filter(
            (e) =>
              !expected.some(
                (a) => japanese(a, config.acceptKana) === japanese(e, config.acceptKana),
              ),
          ),
          example: example ? structuredClone(example) : undefined,
        };
      }
      if (id === 'reading' || (id === 'mental' && mentalDirection === 'reading'))
        expected = [w.reading, ...w.readings];
      return {
        id: uid(),
        exercise: id,
        skill: id === 'mental' ? mentalDirection : skill,
        recallDirection: id === 'mental' ? mentalDirection : undefined,
        targets: structuredClone(targets),
        choices,
        prompt,
        expected: [...expected],
        acceptKana: config.acceptKana,
      };
    },
    evaluate: (q, answer, target) => {
      if (render === 'choice' || render === 'matching')
        return answer === (target ?? q.targets[0]).id;
      if (id === 'ja-en-type') return q.expected.some((e) => english(e) === english(answer));
      return q.expected.some(
        (e) =>
          japanese(e, id === 'reading' || q.acceptKana) ===
          japanese(answer, id === 'reading' || q.acceptKana),
      );
    },
  };
}
export const exercises: Exercise[] = [
  create(
    'matching',
    'Matching pairs',
    'Find the connections. Match words and meanings.',
    'recognition',
    '結',
    'matching',
  ),
  create(
    'ja-en-choice',
    'Japanese → English',
    'See the word. Find its meaning.',
    'recognition',
    '訳',
    'choice',
  ),
  create(
    'en-ja-choice',
    'English → Japanese',
    'Find the Japanese word that fits.',
    'recognition',
    '選',
    'choice',
  ),
  create(
    'ja-en-type',
    'Meaning recall',
    'Put the meaning into your own words.',
    'meaning',
    '思',
    'typing',
  ),
  create(
    'en-ja-type',
    'Japanese recall',
    'Bring the Japanese word to mind.',
    'production',
    '書',
    'typing',
  ),
  create('reading', 'Kanji reading', 'Read the kanji. Type its kana.', 'reading', '読', 'typing'),
  create(
    'mental',
    'Mental recall',
    'Recall mentally or aloud, reveal, then assess yourself.',
    'meaning',
    '想',
    'mental',
  ),
  create(
    'introduction',
    'Meet a word',
    'Study its written form, reading, meaning and example.',
    'recognition',
    '新',
    'introduction',
  ),
];
for (const [id, name, skill] of [
  ['context-meaning', 'Meaning in context', 'understanding'],
  ['sentence-completion', 'Sentence completion', 'contextual'],
  ['sentence-choice', 'Scaffolded completion', 'recognition'],
] as const) {
  const eligibleExamples = (w: Word, examples: Example[]) =>
    examples.filter(
      (e) =>
        e.targetVocabularyId === w.id &&
        e.targetSurface &&
        (id === 'context-meaning'
          ? e.contextMeanings?.length
          : e.segments.filter((s) => s.blank).length === 1 &&
            e.segments.some((s) => s.blank && s.acceptedAnswers.length) &&
            (id !== 'sentence-choice' || !!e.distractors?.length)),
    );
  exercises.push({
    id,
    name,
    skill,
    description:
      id === 'context-meaning'
        ? 'Recall the target expression’s authored meaning.'
        : 'Complete an explicitly authored sentence blank.',
    symbol: '文',
    render: id === 'sentence-choice' ? 'choice' : 'typing',
    eligible: (w, _pool, examples = []) => eligibleExamples(w, examples).length > 0,
    generate: (w, _pool, rng, config, _limit, examples = []) => {
      const candidates = eligibleExamples(w, examples).filter(
        (e) =>
          id === 'context-meaning' ||
          config.contextualVariant !== 'japanese-only' ||
          e.japaneseOnly,
      );
      const e = candidates[Math.floor(rng() * candidates.length)];
      if (!e) throw new Error('No authored contextual sentence available.');
      const expected =
        id === 'context-meaning'
          ? e.contextMeanings!
          : e.segments.find((s) => s.blank)!.acceptedAnswers;
      const choices =
        id === 'sentence-choice'
          ? shuffle(
              [
                { id: w.id, label: expected[0] },
                ...[...new Set(e.distractors)]
                  .filter(
                    (d) =>
                      !expected.some(
                        (a) => japanese(a, config.acceptKana) === japanese(d, config.acceptKana),
                      ),
                  )
                  .slice(0, 3)
                  .map((label, i) => ({ id: `distractor:${e.id}:${i}`, label })),
              ],
              rng,
            )
          : [];
      if (id === 'sentence-choice' && choices.length < 2)
        throw new Error('Scaffolding needs a distinct authored distractor.');
      return {
        id: uid(),
        exercise: id,
        skill,
        targets: [structuredClone(w)],
        prompt:
          id === 'context-meaning'
            ? e.japanese
            : e.segments.map((s) => (s.blank ? '＿＿＿' : s.text)).join(''),
        expected: [...expected],
        choices,
        acceptKana: config.acceptKana,
        example: structuredClone(e),
        contextualVariant:
          id === 'context-meaning' ? undefined : (config.contextualVariant ?? 'translation'),
      };
    },
    evaluate: (q, answer) =>
      id === 'sentence-choice'
        ? answer === q.targets[0].id
        : q.expected.some((e) =>
            id === 'context-meaning'
              ? english(e) === english(answer)
              : japanese(e, q.acceptKana) === japanese(answer, q.acceptKana),
          ),
  });
}
export const registry = Object.fromEntries(exercises.map((e) => [e.id, e])) as Record<
  ExerciseId,
  Exercise
>;
