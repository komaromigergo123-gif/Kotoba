import { canBuild, characters } from '../domain/characters';
import { japanese, type Question, type Word } from '../domain/models';
import { shuffle, type Random } from './random';

const similarKanji = [
  '未末',
  '土士',
  '日目白百',
  '木本禾',
  '入人人八',
  '大犬太天夫',
  '待持侍時',
  '間問聞門開閉',
  '買貝員貸貨',
  '選撰遷',
  '択沢訳釈',
  '近辺返逆',
  '休体本',
  '語話読説詰',
  '校交効較',
  '鳥島烏',
  '海毎梅',
  '晴清情精請',
  '飲飯飼',
  '線緑縁',
  '場陽湯揚',
  '側測則',
  '準進集',
  '想相箱',
  '紙低底',
  '学覚営',
  '橋機横構',
];
const commonKanji = characters('日月木水火大小中上下山川田人口手山時間本生先見行来書食読');
const hiragana = characters(
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんっゃゅょ',
);
const katakana = characters(
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンッャュョー',
);
const japaneseCharacter = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]/u;

export function eligibleTileWords(pool: Word[], practiced: Pick<ReadonlySet<string>, 'has'>) {
  return pool.filter((word) => practiced.has(word.id) || word.familiarity === 'familiar');
}

// Apply to tiles only. These remain different written answers.
const horizontalLines = new Set(characters('ーｰ一–—―‐‑-−﹘－⼀'));
const confusable = (part: string, tiles: Iterable<string>) =>
  horizontalLines.has(part) && [...tiles].some((tile) => horizontalLines.has(tile));

const learnedCharacterCache = new WeakMap<Word[], string[]>();
function learnedCharacters(words: Word[]) {
  const cached = learnedCharacterCache.get(words);
  if (cached) return cached;
  const values = [...new Set(words.flatMap((word) => characters(japanese(word.japanese))))];
  learnedCharacterCache.set(words, values);
  return values;
}

/** Include the highest multiplicity needed by any authored spelling. */
export function wordTiles(expected: string[], learned: Word[], rng: Random, avoid: string[] = []) {
  const required = new Map<string, number>();
  for (const answer of expected) {
    const counts = new Map<string, number>();
    for (const part of characters(japanese(answer))) {
      const count = (counts.get(part) ?? 0) + 1;
      counts.set(part, count);
      required.set(part, Math.max(count, required.get(part) ?? 0));
    }
  }
  const tiles = [...required].flatMap(([part, count]) => Array<string>(count).fill(part));
  const targetCount = Math.max(10, tiles.length + 3);
  const target = characters(japanese(expected[0]));
  const seen = new Set(tiles);
  const avoidable = [...new Set(avoid.map((answer) => japanese(answer)))].filter(
    (answer) => !canBuild(tiles, answer),
  );
  const deferred = new Set<string>();
  const add = (pool: string[], limit = targetCount - tiles.length) => {
    for (const part of shuffle([...new Set(pool)], rng)) {
      if (!limit || tiles.length === targetCount) break;
      if (seen.has(part) || !japaneseCharacter.test(part) || confusable(part, seen)) continue;
      if (avoidable.some((answer) => answer.includes(part) && canBuild([...tiles, part], answer))) {
        deferred.add(part);
        continue;
      }
      seen.add(part);
      tiles.push(part);
      limit--;
    }
  };
  add(
    similarKanji.filter((group) => target.some((part) => group.includes(part))).flatMap(characters),
    3,
  );
  add(learnedCharacters(learned));
  const scriptFallback = [
    ...(target.some((part) => /\p{Script=Han}/u.test(part)) ? commonKanji : []),
    ...(target.some((part) => /\p{Script=Hiragana}/u.test(part)) ? hiragana : []),
    ...(target.some((part) => /[\p{Script=Katakana}ー]/u.test(part)) ? katakana : []),
  ];
  add(scriptFallback);
  add([...commonKanji, ...hiragana, ...katakana]);
  // Keep the board usable even if nearly every suitable distractor forms another answer.
  for (const part of deferred) {
    if (tiles.length === targetCount) break;
    if (!confusable(part, seen)) {
      seen.add(part);
      tiles.push(part);
    }
  }
  const shuffled = shuffle(tiles, rng);
  if (target.length > 1 && target.every((part, i) => shuffled[i] === part)) {
    const distractors = shuffled.flatMap((part, i) => (required.has(part) ? [] : [i]));
    const i = distractors[Math.floor(rng() * distractors.length)];
    const j = Math.floor(rng() * target.length);
    if (i !== undefined) [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export function constructibleEquivalents({ equivalents, expected, tiles }: Question) {
  return (equivalents ?? []).filter(
    (answer) =>
      expected.some((form) => japanese(form) === japanese(answer)) &&
      canBuild(tiles ?? [], japanese(answer)),
  );
}
