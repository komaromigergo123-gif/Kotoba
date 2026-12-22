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
import {
  contextualAnswers,
  meaningAnswers,
  meaningsOf,
  senseDetails,
  translationReviewKey,
  unresolvedSense,
} from '../domain/meanings';
import { shuffle, type Random } from './random';
import { canBuild } from '../domain/characters';
import { wordTiles } from './wordBuilding';
export { seeded, shuffle, type Random } from './random';
export const replacementExercise = (id: ExerciseId): ExerciseId =>
  id === 'en-ja-type' ? 'word-building' : id;

export function currentExercises(config: Config): Config {
  const exercises = [...new Set(config.exercises.map(replacementExercise))].filter(
    (id) => id !== 'context-meaning',
  );
  return {
    ...config,
    // A19: Japanese-only completion is retired; saved questions keep their recorded variant.
    contextualVariant: 'translation',
    exercises: exercises.length || !config.exercises.length ? exercises : ['ja-en-type'],
    weakSkill: config.weakSkill === 'understanding' ? 'meaning' : config.weakSkill,
    preferredExercises:
      config.preferredExercises &&
      Object.fromEntries(
        Object.entries(config.preferredExercises)
          .filter(([, exercise]) => exercise !== 'context-meaning')
          .map(([id, exercise]) => [id, replacementExercise(exercise)]),
      ),
  };
}

const sameWriting = (a: Word, b: Word) => japanese(a.japanese) === japanese(b.japanese);
const answerKeys = (word: Word) => new Set(meaningAnswers(word).map(translationReviewKey));
const shareKey = (a: Set<string>, b: Set<string>) => {
  for (const key of b) if (a.has(key)) return true;
  return false;
};
export const overlaps = (a: Word, b: Word) => shareKey(answerKeys(a), answerKeys(b));
/**
 * Normalized answers and writing per word of one pool (v0.17.0). Pairing compares every word with
 * a whole library, so each word is normalized once per pool, like the pool's other indexes.
 */
type WordKeys = { answers: Set<string>; writing: string };
const poolKeys = new WeakMap<Map<string, Word[]>, Map<Word, WordKeys>>();
function keysIn(indexed: Map<string, Word[]>, word: Word) {
  let keys = poolKeys.get(indexed);
  if (!keys) poolKeys.set(indexed, (keys = new Map()));
  let own = keys.get(word);
  if (!own) keys.set(word, (own = { answers: answerKeys(word), writing: japanese(word.japanese) }));
  return own;
}
const japaneseForms = (word: Word) => [
  word.japanese,
  ...word.acceptedJapanese,
  word.reading,
  ...word.readings,
];
const japaneseOverlap = (a: Word, b: Word) => {
  const forms = new Set(japaneseForms(a).map((text) => japanese(text, true)));
  return japaneseForms(b).some((text) => forms.has(japanese(text, true)));
};
const collidingReadings = (word: Word, pool: Word[]) => {
  const expected = new Set([word.reading, ...word.readings].map((r) => japanese(r, true)));
  return (formsByWriting(pool).get(japanese(word.japanese)) ?? []).some(
    (other) =>
      other.id !== word.id &&
      [other.reading, ...other.readings].some((r) => !expected.has(japanese(r, true))),
  );
};
const sharesReading = (a: Word, b: Word) => {
  const readings = new Set([a.reading, ...a.readings].map((r) => japanese(r, true)));
  return [b.reading, ...b.readings].some((r) => readings.has(japanese(r, true)));
};
const meaningIndices = new WeakMap<Word[], Map<string, Word[]>>();
function formsByMeaning(pool: Word[]) {
  const cached = meaningIndices.get(pool);
  if (cached) return cached;
  const index = new Map<string, Word[]>();
  for (const word of pool)
    for (const key of new Set(meaningAnswers(word).map(english))) {
      const list = index.get(key);
      if (list) list.push(word);
      else index.set(key, [word]);
    }
  meaningIndices.set(pool, index);
  return index;
}
const writingIndices = new WeakMap<Word[], Map<string, Word[]>>();
function formsByWriting(pool: Word[]) {
  const cached = writingIndices.get(pool);
  if (cached) return cached;
  const index = new Map<string, Word[]>();
  for (const word of pool) {
    const key = japanese(word.japanese);
    const list = index.get(key);
    if (list) list.push(word);
    else index.set(key, [word]);
  }
  writingIndices.set(pool, index);
  return index;
}
function safePair(a: Word, b: Word, indexed: Map<string, Word[]>, reverse = false) {
  if (a.id === b.id) return false;
  const keysA = keysIn(indexed, a);
  const keysB = keysIn(indexed, b);
  if (keysA.writing === keysB.writing || shareKey(keysA.answers, keysB.answers)) return false;
  if (reverse) return !japaneseOverlap(a, b);
  const clashes = (own: Word, writing: string, other: WordKeys) =>
    indexed
      .get(writing)
      ?.some(
        (word) => word.id !== own.id && shareKey(keysIn(indexed, word).answers, other.answers),
      );
  return !clashes(a, keysA.writing, keysB) && !clashes(b, keysB.writing, keysA);
}

export function distractors(target: Word, words: Word[], reverse = false) {
  const indexed = formsByWriting(words);
  return words.filter((word) => safePair(target, word, indexed, reverse));
}

export const MATCHING_PAIRS = 5;

/** Search past incompatible early picks before accepting a shorter board. */
export function matchingRound(
  target: Word,
  candidates: Word[],
  scope: Word[],
  limit: number,
  canAdd: (word: Word, selected: Word[]) => boolean = () => true,
) {
  const index = formsByWriting(scope);
  let best = [target];
  const search = (selected: Word[], remaining: Word[]): boolean => {
    if (selected.length > best.length) best = selected;
    if (best.length >= limit) return true;
    for (
      let i = 0;
      i < remaining.length && selected.length + remaining.length - i > best.length;
      i++
    ) {
      const word = remaining[i];
      if (!canAdd(word, selected)) continue;
      if (selected.length + 1 === limit) {
        best = [...selected, word];
        return true;
      }
      if (
        search(
          [...selected, word],
          remaining.slice(i + 1).filter((other) => safePair(word, other, index)),
        )
      )
        return true;
    }
    return false;
  };
  search(
    [target],
    candidates.filter((word) => safePair(target, word, index)),
  );
  return best;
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
    answerPool?: Word[],
  ) => Question;
  evaluate: (q: Question, answer: string, target?: Word) => boolean;
  render: 'matching' | 'choice' | 'typing' | 'mental' | 'introduction' | 'word-building';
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
          japanese(w.japanese, true) !== japanese(w.reading, true) &&
          !collidingReadings(w, pool)
        : render === 'matching' || render === 'choice'
          ? pool.some((other) => safePair(w, other, formsByWriting(pool), id === 'en-ja-choice'))
          : true,
    generate: (w, pool, rng, config, limit, examples = [], answerPool = pool) => {
      let targets = [w];
      let choices: Question['choices'] = [];
      let prompt = w.japanese;
      const mentalDirection = config.mentalDirection ?? 'meaning';
      const meaningRecall =
        id === 'ja-en-type' || (id === 'mental' && mentalDirection === 'meaning');
      const indexed = formsByWriting(pool);
      const alike = meaningRecall
        ? (formsByWriting(answerPool).get(japanese(w.japanese)) ?? []).filter(
            (word) => word.id !== w.id,
          )
        : [];
      // Words written alike but read differently (人気 にんき, ひとけ) are told apart beside the
      // prompt (v0.17.0, 29A), so only the tested word counts. Words that also share a reading
      // cannot be told apart: their meanings stay accepted.
      const applicable = alike.filter((word) => sharesReading(w, word));
      const others = alike.filter((word) => !sharesReading(w, word));
      const disambiguation = !others.length
        ? undefined
        : id === 'mental'
          ? // Flashcards ask for the reading too: name the readings it is not.
            { notReadings: [...new Set(others.map((word) => word.reading))] }
          : { reading: w.reading };
      let expected = [...new Set([w, ...applicable].flatMap(meaningAnswers))];
      const otherMeanings = applicable.length
        ? [...new Set(applicable.flatMap((word) => word.meanings))].filter(
            (meaning) => !w.meanings.includes(meaning),
          )
        : undefined;
      const production =
        id === 'en-ja-type' ||
        id === 'word-building' ||
        id === 'en-ja-choice' ||
        (id === 'mental' && mentalDirection === 'production');
      // Word-level accepted answers are not senses (v0.16.7): only sense details widen the prompt.
      const senses = senseDetails(w).length ? meaningsOf(w) : meaningsOf(w).slice(0, 1);
      const competing = (meaning: string) =>
        (formsByMeaning(answerPool).get(english(meaning)) ?? []).filter(
          (other) => other.id !== w.id,
        );
      const distinctSenses =
        production && senses.length > 1
          ? senses.filter(
              (sense) => !competing(sense.meaning).some((other) => !sameWriting(w, other)),
            )
          : [];
      const availableSenses = distinctSenses.length ? distinctSenses : senses;
      const sense = production
        ? availableSenses.length === 1
          ? availableSenses[0]
          : availableSenses[Math.floor(rng() * availableSenses.length)]
        : undefined;
      if (id === 'matching') {
        targets = matchingRound(w, shuffle(pool, rng), pool, Math.min(6, limit));
        choices = shuffle(targets, rng).map((t) => ({ id: t.id, label: t.meanings[0] }));
        prompt = 'Match each Japanese word to its meaning';
      }
      if (render === 'choice') {
        const reverse = id === 'en-ja-choice';
        const possible = shuffle(distractors(w, pool, reverse), rng);
        const similar = possible.filter((x) => x.tags.some((t) => w.tags.includes(t)));
        const candidates = [...similar, ...possible.filter((x) => !similar.includes(x))];
        const options = [w];
        for (const c of candidates) {
          if (options.length === 4) break;
          if (options.every((target) => safePair(target, c, indexed, reverse))) options.push(c);
        }
        choices = shuffle(options, rng).map((t) => ({
          id: t.id,
          label: reverse ? t.japanese : t.meanings[0],
          ...(reverse ? { reading: t.reading } : {}),
        }));
        if (reverse) {
          prompt = sense?.meaning ?? w.meanings[0];
          expected = [w.japanese];
        }
      }
      if (
        id === 'en-ja-type' ||
        id === 'word-building' ||
        (id === 'mental' && mentalDirection === 'production')
      ) {
        const acceptKana = id !== 'word-building' && config.acceptKana;
        prompt = sense?.meaning ?? w.meanings[0];
        expected = [
          w.japanese,
          ...w.acceptedJapanese,
          ...(acceptKana ? [w.reading, ...w.readings] : []),
        ];
        // Same authored definition may legitimately name another entry. Accept it,
        // but record equivalent responses separately from evidence for this target.
        const equivalents = competing(prompt).flatMap((other) => [
          other.japanese,
          ...other.acceptedJapanese,
          ...(acceptKana ? [other.reading, ...other.readings] : []),
        ]);
        if (id === 'word-building') expected = expected.filter((answer) => japanese(answer));
        const alternatives =
          id === 'word-building' ? equivalents.filter((answer) => japanese(answer)) : equivalents;
        const distinctAlternatives = alternatives.filter(
          (e) => !expected.some((a) => japanese(a, acceptKana) === japanese(e, acceptKana)),
        );
        const ordinaryBoard =
          id === 'word-building' &&
          (!config.mode || config.mode === 'practice') &&
          !config.guidedCheck;
        const tiles =
          id === 'word-building'
            ? ordinaryBoard
              ? wordTiles(expected, pool, rng, distinctAlternatives)
              : wordTiles([...expected, ...alternatives], pool, rng)
            : undefined;
        // Keep the saved expected forms buildable for existing backup and sync readers.
        // Preserve the full set of equivalent vocabulary forms separately.
        const offered = ordinaryBoard
          ? alternatives.filter((answer) => canBuild(tiles!, japanese(answer)))
          : alternatives;
        const example = examples.find(
          (e) =>
            e.targetVocabularyId === w.id &&
            (sense?.id ? e.meaningId === sense.id : contextualAnswers(w, e).includes(prompt)),
        );
        return {
          id: uid(),
          exercise: id,
          skill: id === 'mental' ? 'production' : skill,
          recallDirection: id === 'mental' ? 'production' : undefined,
          targets: [structuredClone(w)],
          choices,
          prompt,
          expected: [...new Set([...expected, ...offered])],
          acceptKana,
          tiles,
          equivalents: distinctAlternatives,
          example: example ? structuredClone(example) : undefined,
        };
      }
      if (id === 'reading' || (id === 'mental' && mentalDirection === 'reading'))
        expected = [w.reading, ...w.readings];
      return {
        id: uid(),
        exercise: id,
        skill: id === 'mental' ? mentalDirection : skill,
        // The default now combines meaning and reading. Keep explicit directions in old snapshots.
        recallDirection:
          id === 'mental' && mentalDirection !== 'meaning' ? mentalDirection : undefined,
        targets: structuredClone(targets),
        choices,
        prompt,
        expected: [...expected],
        otherMeanings,
        ...(disambiguation ? { disambiguation } : {}),
        acceptKana: config.acceptKana,
      };
    },
    evaluate: (q, answer, target) => {
      if (render === 'choice' || render === 'matching')
        return answer === (target ?? q.targets[0]).id;
      if (id === 'word-building') {
        const assembled = answer.normalize('NFKC');
        return (
          canBuild(q.tiles ?? [], assembled) && q.expected.some((e) => japanese(e) === assembled)
        );
      }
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
    'Match Japanese words with their meanings.',
    'recognition',
    '結',
    'matching',
  ),
  create(
    'ja-en-choice',
    'Japanese → English',
    'Choose the English meaning.',
    'recognition',
    '訳',
    'choice',
  ),
  create(
    'en-ja-choice',
    'English → Japanese',
    'Choose the Japanese word.',
    'recognition',
    '選',
    'choice',
  ),
  create('ja-en-type', 'Type the meaning', 'Type an English meaning.', 'meaning', '思', 'typing'),
  create(
    'word-building',
    'Word building',
    'Build the Japanese word.',
    'construction',
    '組',
    'word-building',
  ),
  create('reading', 'Type the reading', 'Type the kana reading.', 'reading', '読', 'typing'),
  create(
    'mental',
    'Flashcards',
    'Recall the meaning and reading, then rate yourself.',
    'meaning',
    '想',
    'mental',
  ),
  create(
    'introduction',
    'Vocabulary introduction',
    'Study its written form, reading, meaning and example.',
    'recognition',
    '新',
    'introduction',
  ),
];
const contextualExercises = (
  [
    ['context-meaning', 'Meaning in context', 'understanding'],
    ['sentence-completion', 'Sentence completion', 'contextual'],
    ['sentence-choice', 'Sentence completion (multiple choice)', 'recognition'],
  ] as const
).map(([id, name, skill]): Exercise => {
  const eligibleExamples = (w: Word, examples: Example[]) =>
    examples.filter(
      (e) =>
        e.targetVocabularyId === w.id &&
        !unresolvedSense(w, e) &&
        (id === 'context-meaning'
          ? contextualAnswers(w, e).length && (e.targetSurface || e.meaningId)
          : e.targetSurface &&
            e.segments.filter((s) => s.blank).length === 1 &&
            e.segments.some((s) => s.blank && s.acceptedAnswers.length) &&
            (id !== 'sentence-choice' || !!e.distractors?.length)),
    );
  return {
    id,
    name,
    skill,
    description:
      id === 'context-meaning'
        ? 'Recall the highlighted expression’s meaning.'
        : id === 'sentence-choice'
          ? 'Choose the missing Japanese expression.'
          : 'Type the missing Japanese expression.',
    symbol: '文',
    render: id === 'sentence-choice' ? 'choice' : 'typing',
    eligible: (w, _pool, examples = []) => eligibleExamples(w, examples).length > 0,
    generate: (w, _pool, rng, config, _limit, examples = []) => {
      const candidates = eligibleExamples(w, examples);
      const e = candidates[Math.floor(rng() * candidates.length)];
      if (!e) throw new Error('No authored contextual sentence available.');
      const blank = e.segments.find((segment) => segment.blank);
      let expected: string[];
      if (id === 'context-meaning') expected = contextualAnswers(w, e);
      else {
        expected = [...blank!.acceptedAnswers];
        if (id === 'sentence-completion') {
          expected.push(blank!.text);
          // The word's authored reading is valid only for the same written form.
          // Authors can list contextual inflections and their readings explicitly.
          if (japanese(blank!.text) === japanese(w.japanese)) expected.push(w.reading);
        }
      }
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
        expected: [...new Set(expected)],
        choices,
        acceptKana: id === 'sentence-completion' || config.acceptKana,
        example: structuredClone(e),
        contextualVariant: id === 'context-meaning' ? undefined : 'translation',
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
  };
});
exercises.push(...contextualExercises.filter(({ id }) => id !== 'context-meaning'));

const legacyTyping = create(
  'en-ja-type',
  'Japanese recall (typing)',
  'Type the Japanese word.',
  'production',
  '書',
  'typing',
);
export const registry = Object.fromEntries(
  [...exercises, legacyTyping, contextualExercises[0]].map((e) => [e.id, e]),
) as Record<ExerciseId, Exercise>;
