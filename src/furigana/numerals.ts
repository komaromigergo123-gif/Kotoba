/**
 * Readings of kanji numbers and their counters (v0.14.9, D22). Dictionary analyzers read the
 * number and the counter as separate words (三/匹 → さん/ひき, 一/人 → いち/にん), so the sound
 * changes of counting (さんびき, ひとり, ついたち) are applied here from fixed rules. A reading is
 * returned only where these rules determine it; anything else keeps the analyzer's reading.
 */

const digits: Record<string, number> = {
  〇: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
export const isNumeral = (c: string) => c in digits || c in units;

/** The value of a kanji number (二十, 三千, 一万五千), or undefined when it is not one. */
export function numberValue(text: string): number | undefined {
  if (!text || ![...text].every(isNumeral)) return undefined;
  let total = 0;
  let section = 0;
  let digit: number | undefined;
  for (const c of text) {
    if (c in digits) {
      if (digit !== undefined) return undefined; // 二三 is a range, not a number
      digit = digits[c];
      continue;
    }
    const unit = units[c];
    if (digit === 0) return undefined;
    if (unit === 10000) {
      if (total) return undefined;
      total = (section + (digit ?? 0) || 1) * unit;
      section = 0;
    } else {
      if (section % (unit * 10)) return undefined; // 十百: units out of order
      section += (digit ?? 1) * unit;
    }
    digit = undefined;
  }
  const value = total + section + (digit ?? 0);
  return value > 0 && value < 100000000 ? value : undefined;
}

const ones = ['', 'いち', 'に', 'さん', 'よん', 'ご', 'ろく', 'なな', 'はち', 'きゅう'];
const hundreds = ['', 'ひゃく', 'にひゃく', 'さんびゃく', 'よんひゃく', 'ごひゃく', 'ろっぴゃく'];
hundreds.push('ななひゃく', 'はっぴゃく', 'きゅうひゃく');
const thousands = ['', 'せん', 'にせん', 'さんぜん', 'よんせん', 'ごせん', 'ろくせん', 'ななせん'];
thousands.push('はっせん', 'きゅうせん');

/** The plain reading of one element of a number: 3, 30, 300 or 3000. */
function element(e: number): string {
  if (e < 10) return ones[e];
  if (e < 100) return (e >= 20 ? ones[e / 10] : '') + 'じゅう';
  if (e < 1000) return hundreds[e / 100];
  return thousands[e / 1000];
}

/** The elements of a number below 10,000, largest first (2305 → 2000, 300, 5). */
function elements(n: number) {
  return [1000, 100, 10, 1].map((unit) => (Math.floor(n / unit) % 10) * unit).filter(Boolean);
}

type Final = (e: number) => string | undefined;

/** Reads a number with its last element in the form `final` gives it (the counter's form). */
function read(n: number, final: Final): string | undefined {
  let head = '';
  let rest = n;
  if (n >= 10000) {
    head = (plain(Math.floor(n / 10000)) ?? '') + 'まん';
    rest = n % 10000;
    if (!rest) {
      const last = final(10000);
      return last === undefined ? undefined : head.slice(0, -2) + last;
    }
  }
  const list = elements(rest);
  const last = final(list.at(-1)!);
  if (last === undefined) return undefined;
  return head + list.slice(0, -1).map(element).join('') + last;
}
const plain = (n: number) => read(n, (e) => (e === 10000 ? 'まん' : element(e)));

/** The element shortened before a counter starting with k, s, t or p (いっ, ろっ, はっ, じゅっ). */
function doubled(e: number) {
  if (e === 1) return 'いっ';
  if (e === 6) return 'ろっ';
  if (e === 8) return 'はっ';
  if (e >= 10 && e < 1000) return element(e).slice(0, -1) + 'っ';
  return undefined;
}
const voiced: Record<string, string> = { は: 'ば', ひ: 'び', ふ: 'ぶ', へ: 'べ', ほ: 'ぼ' };
const plosive: Record<string, string> = { は: 'ぱ', ひ: 'ぴ', ふ: 'ぷ', へ: 'ぺ', ほ: 'ぽ' };
const big = (e: number) => (e === 10000 ? 'まん' : element(e));

/** A counter whose reading does not change (枚, 台, 度…), with listed exceptions. */
const simple =
  (base: string, extra: Record<number, string> = {}): Final =>
  (e) =>
    extra[e] ?? big(e) + base;
/** Counters starting with k, s or t: いっこ, ろっかい, はっさい, じゅっこ, ひゃっかい. */
const geminate =
  (base: string, extra: Record<number, string> = {}): Final =>
  (e) =>
    extra[e] ?? (doubled(e) !== undefined ? doubled(e) + base : big(e) + base);
/** Counters starting with h: いっぽん, さんぼん, ろっぽん, はっぽん, じゅっぽん, せんぼん. */
const labial =
  (base: string, after3: 'voiced' | 'plosive' = 'voiced'): Final =>
  (e) => {
    const p = plosive[base[0]] + base.slice(1);
    const b = voiced[base[0]] + base.slice(1);
    if (doubled(e) !== undefined) return doubled(e) + p;
    if (e === 3) return 'さん' + (after3 === 'voiced' ? b : p);
    if (e === 4 && after3 === 'plosive') return 'よん' + p;
    if (e >= 1000) return big(e) + b;
    return big(e) + base;
  };

/** Counters by their written form. */
const counters: Record<string, Final> = {
  本: labial('ほん'),
  匹: labial('ひき'),
  杯: labial('はい'),
  分: labial('ふん', 'plosive'),
  泊: labial('はく', 'plosive'),
  個: geminate('こ'),
  回: geminate('かい'),
  階: geminate('かい', { 3: 'さんがい' }),
  冊: geminate('さつ'),
  歳: geminate('さい'),
  才: geminate('さい'),
  件: geminate('けん'),
  軒: geminate('けん', { 3: 'さんげん' }),
  曲: geminate('きょく'),
  週: geminate('しゅう', { 6: 'ろくしゅう' }),
  頭: geminate('とう', { 6: 'ろくとう' }),
  点: geminate('てん', { 6: 'ろくてん' }),
  着: geminate('ちゃく', { 6: 'ろくちゃく' }),
  足: geminate('そく', { 3: 'さんぞく', 6: 'ろくそく' }),
  枚: simple('まい'),
  台: simple('だい'),
  番: simple('ばん'),
  度: simple('ど'),
  秒: simple('びょう'),
  倍: simple('ばい'),
  円: simple('えん', { 4: 'よえん' }),
  年: simple('ねん', { 4: 'よねん' }),
  月: simple('がつ', { 4: 'しがつ', 7: 'しちがつ', 9: 'くがつ' }),
  時: simple('じ', { 4: 'よじ', 7: 'しちじ', 9: 'くじ' }),
  人: simple('にん', { 4: 'よにん' }),
};
// 冊, 歳, 才, 週, 件 and 軒 start with s or k but 六 doubles only before k and p sounds.
for (const c of ['冊', '歳', '才']) {
  const rule = counters[c];
  counters[c] = (e) => (e === 6 ? 'ろく' + rule(1)!.slice(2) : rule(e));
}

const days: Record<number, string> = {
  2: 'ふつか',
  3: 'みっか',
  4: 'よっか',
  5: 'いつか',
  6: 'むいか',
  7: 'なのか',
  8: 'ようか',
  9: 'ここのか',
  10: 'とおか',
  14: 'じゅうよっか',
  20: 'はつか',
  24: 'にじゅうよっか',
};

export const isCounter = (c: string) => c in counters || c === '日';

/**
 * The reading of a number followed by a counter (三匹 → さんびき, 一人 → ひとり), or of the number
 * alone when `counter` is empty. `date` reads 一日 as the first of a month (ついたち). Undefined
 * when these rules do not determine the reading.
 */
export function countReading(number: string, counter: string, date = false) {
  const n = numberValue(number);
  if (n === undefined) return undefined;
  if (!counter) return plain(n);
  if (counter === '日') {
    if (n === 1) return date ? 'ついたち' : 'いちにち';
    const day = (e: number) => (e === 7 ? 'しち' : e === 9 ? 'く' : big(e)) + 'にち';
    return days[n] ?? read(n, day);
  }
  if (counter === '人' && n === 1) return 'ひとり';
  if (counter === '人' && n === 2) return 'ふたり';
  if (counter === '歳' && n === 20) return 'はたち';
  const rule = counters[counter];
  return rule && read(n, rule);
}

/** 何 before a counter: なん and the counter as it sounds after 三 (なんぼん, なんがい, なんにち). */
export function whatCountReading(counter: string) {
  if (counter === '日') return 'なんにち';
  if (counter === '分') return 'なんぷん';
  const three = counters[counter]?.(3);
  return three?.startsWith('さん') ? 'なん' + three.slice(2) : undefined;
}
