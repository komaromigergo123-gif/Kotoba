import {
  english,
  japanese,
  uid,
  type Word,
  type Question,
  type ExerciseId,
  type Skill,
  type Config,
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
const overlaps = (a: Word, b: Word) =>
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
  eligible: (w: Word, pool: Word[]) => boolean;
  generate: (w: Word, pool: Word[], rng: Random, config: Config, limit: number) => Question;
  evaluate: (q: Question, answer: string, target?: Word) => boolean;
  render: 'matching' | 'choice' | 'typing';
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
          ? distractors(w, pool, id === 'en-ja-choice' || id === 'matching').length > 0
          : true,
    generate: (w, pool, rng, config, limit) => {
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
      if (id === 'en-ja-type') {
        prompt = w.meanings[0];
        expected = [
          w.japanese,
          ...w.acceptedJapanese,
          ...(config.acceptKana ? [w.reading, ...w.readings] : []),
        ];
      }
      if (id === 'reading') expected = [w.reading, ...w.readings];
      return {
        id: uid(),
        exercise: id,
        skill,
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
    'recall',
    '思',
    'typing',
  ),
  create(
    'en-ja-type',
    'Japanese recall',
    'Bring the Japanese word to mind.',
    'recall',
    '書',
    'typing',
  ),
  create('reading', 'Kanji reading', 'Read the kanji. Type its kana.', 'reading', '読', 'typing'),
];
export const registry = Object.fromEntries(exercises.map((e) => [e.id, e])) as Record<
  ExerciseId,
  Exercise
>;
