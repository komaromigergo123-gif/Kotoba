import { completionAnswers } from './conjugation';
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
import { hasSentenceChoices, orderedChoices, singleBlank, wrongChoices } from './sentenceChoices';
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

// Only explicit links, authored context glosses or a single possible sense are reliable.
// Never assign another sense's sentence just because it mentions the same word.
function cueExample(word: Word, sense: ReturnType<typeof meaningsOf>[number], examples: Example[]) {
  const own = examples.filter(
    (e) =>
      e.targetVocabularyId === word.id ||
      (!e.targetVocabularyId && e.vocabularyIds.includes(word.id)),
  );
  const linked = sense.id && own.find((e) => e.meaningId === sense.id);
  if (linked) return linked;
  const general = own.filter((e) => !e.meaningId);
  return (
    general.find((e) => e.contextMeanings?.some((m) => english(m) === english(sense.meaning))) ??
    (word.meanings.length === 1 ? general.find((e) => !e.contextMeanings?.length) : undefined)
  );
}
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
    /** Every sentence in scope, whose inflected forms can serve as automatic choices. */
    context?: Example[],
    /** A still-valid cue when refreshing a pending question after an edit. */
    plannedMeaning?: string,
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
    generate: (
      w,
      pool,
      rng,
      config,
      limit,
      examples = [],
      answerPool = pool,
      _context,
      plannedMeaning,
    ) => {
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
      const senses = production ? meaningsOf(w) : [];
      const competing = (meaning: string) =>
        (formsByMeaning(answerPool).get(english(meaning)) ?? []).filter(
          (other) => other.id !== w.id && !other.archived,
        );
      const forms = (meaning: string) => [
        w.japanese,
        ...w.acceptedJapanese,
        ...(senseDetails(w).find((d) => d.meaning === meaning)?.acceptedJapanese ?? []),
      ];
      const conflicts = (meaning: string) => {
        const accepted = new Set(
          [...forms(meaning), w.reading, ...w.readings].map((v) => japanese(v, true)),
        );
        return competing(meaning).filter((other) => !accepted.has(japanese(other.japanese, true)));
      };
      const unique = senses.filter((s) => !conflicts(s.meaning).length);
      // Keep the first gloss of an unstructured entry where it is already clear.
      const available = unique.length ? unique : senses;
      const sense =
        senses.find((item) => item.meaning === plannedMeaning) ??
        (available.length > 1 && senseDetails(w).length
          ? available[Math.floor(rng() * available.length)]
          : available[0]);
      const notWords = sense
        ? [
            ...new Set(
              conflicts(sense.meaning).map((other) =>
                sharesReading(w, other) || other.reading === other.japanese
                  ? other.japanese
                  : other.japanese + ' (' + other.reading + ')',
              ),
            ),
          ]
        : [];
      const cue = sense
        ? {
            ...(sense.id ? { meaningId: sense.id } : {}),
            ...(notWords.length ? { disambiguation: { notWords } } : {}),
            example: structuredClone(cueExample(w, sense, examples)),
          }
        : {};
      if (id === 'matching') {
        targets = matchingRound(w, shuffle(pool, rng), pool, Math.min(6, limit));
        choices = shuffle(targets, rng).map((t) => ({ id: t.id, label: t.meanings[0] }));
        prompt = 'Match each Japanese word to its meaning';
      }
      if (render === 'choice') {
        const reverse = id === 'en-ja-choice';
        const possible = shuffle(distractors(w, pool, reverse), rng);
        const similar = possible.filter((x) => x.tags.some((t) => w.tags.includes(t)));
        const similarWords = new Set(similar);
        const candidates = [...similar, ...possible.filter((x) => !similarWords.has(x))];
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
        expected = [...forms(prompt), ...(acceptKana ? [w.reading, ...w.readings] : [])];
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
          ...cue,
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
        ...cue,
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
  const eligibleExamples = (w: Word, examples: Example[], pool: Word[]) =>
    examples.filter(
      (e) =>
        e.targetVocabularyId === w.id &&
        !unresolvedSense(w, e) &&
        (id === 'context-meaning'
          ? contextualAnswers(w, e).length && (e.targetSurface || e.meaningId)
          : e.targetSurface &&
            singleBlank(e) &&
            (id !== 'sentence-choice' || hasSentenceChoices(w, e, pool))),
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
          : 'Complete the sentence using the correct form.',
    symbol: '文',
    render: id === 'sentence-choice' ? 'choice' : 'typing',
    eligible: (w, pool, examples = []) => eligibleExamples(w, examples, pool).length > 0,
    generate: (w, pool, rng, config, _limit, examples = [], answerPool = pool, context = []) => {
      const candidates = eligibleExamples(w, examples, pool);
      const e = candidates[Math.floor(rng() * candidates.length)];
      if (!e) throw new Error('No authored contextual sentence available.');
      const blank = e.segments.find((segment) => segment.blank);
      let expected: string[];
      if (id === 'context-meaning') expected = contextualAnswers(w, e);
      else {
        expected = [...blank!.acceptedAnswers];
        if (id === 'sentence-completion') {
          expected = completionAnswers(w, blank!.text, expected);
        }
      }
      const wrong =
        id === 'sentence-choice' ? wrongChoices(w, e, pool, rng, answerPool, context) : [];
      if (id === 'sentence-choice' && !wrong.length)
        throw new Error('This sentence needs eligible words that are clearly different answers.');
      const choices = wrong.length
        ? orderedChoices([{ id: w.id, label: expected[0] }, ...wrong], rng)
        : [];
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
