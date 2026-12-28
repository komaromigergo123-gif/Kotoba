import { japanese, type Word, type Question } from '../domain/models';

const fold = (s: string) => japanese(s, true);
// Match both sides of a transformation. Never infer the verb class from a る ending alone.
const endings: Record<string, string[]> = {
  う: ['った', 'わない', 'います'],
  つ: ['った', 'たない', 'ちます'],
  る: ['った', 'らない', 'ります'],
  む: ['んだ', 'まない', 'みます'],
  ぶ: ['んだ', 'ばない', 'びます'],
  ぬ: ['んだ', 'なない', 'にます'],
  く: ['いた', 'かない', 'きます'],
  ぐ: ['いだ', 'がない', 'ぎます'],
  す: ['した', 'さない', 'します'],
  い: ['かった', 'くない', 'いです'],
};
const instructions = [
  'use the past tense',
  'use the negative form',
  'use the polite form',
  'use the polite past tense',
  'use the negative past tense',
  'use the polite negative form',
];
export function sentenceForm(word: Pick<Word, 'japanese' | 'reading'>, surface: string) {
  const written = fold(word.japanese),
    reading = fold(word.reading),
    target = fold(surface);
  if (!target || !written || !reading || [written, reading].includes(target)) return;
  const options: [string, string, string[], string[]][] = [];
  const add = (suffix: string, forms: string[], sound = suffix, kana = forms) => {
    if (written.endsWith(suffix) && reading.endsWith(sound))
      options.push([
        written.slice(0, -suffix.length),
        reading.slice(0, -sound.length),
        forms,
        kana,
      ]);
  };
  if (written.endsWith('する')) add('する', ['した', 'しない', 'します']);
  else if (written === '来る' || written === 'くる')
    add(
      written,
      written === '来る' ? ['来た', '来ない', '来ます'] : ['きた', 'こない', 'きます'],
      'くる',
      ['きた', 'こない', 'きます'],
    );
  else if (written === '行く' || written === 'いく') add('く', ['った', 'かない', 'きます']);
  else if (written === 'いい' || written === '良い')
    add(
      written,
      written === 'いい'
        ? ['よかった', 'よくない', 'いいです']
        : ['良かった', '良くない', '良いです'],
      'いい',
      ['よかった', 'よくない', 'いいです'],
    );
  else {
    const end = written.slice(-1);
    if (endings[end]) add(end, endings[end]);
    if (/[いきぎしじちぢにひびぴみりえけげせぜてでねへべぺめれ]る$/u.test(reading))
      add('る', ['た', 'ない', 'ます']);
  }
  function expand(stem: string, [past, negative, polite]: string[]) {
    return [
      past,
      negative,
      polite,
      polite.endsWith('ます') ? polite.slice(0, -2) + 'ました' : '',
      negative.slice(0, -1) + 'かった',
      polite.endsWith('ます') ? polite.slice(0, -2) + 'ません' : '',
    ].map((form) => (form ? stem + form : ''));
  }
  for (const [stem, sound, forms, kana] of options) {
    const kanji = expand(stem, forms),
      readings = expand(sound, kana);
    const index = kanji.findIndex((form, i) => target === form || target === readings[i]);
    if (index < 0) continue;
    return {
      answers: [kanji[index], readings[index]],
      dictionary: [written, reading],
      message: 'Correct word, but ' + instructions[index] + '.',
    };
  }
}
export function completionAnswers(word: Word, text: string, authored: string[]) {
  const form = sentenceForm(word, text);
  const allowed = form ? authored.filter((a) => !form.dictionary.includes(fold(a))) : authored;
  return [
    ...new Set(
      [
        ...allowed,
        text,
        ...(form?.answers ?? (fold(text) === fold(word.japanese) ? [word.reading] : [])),
      ].filter(Boolean),
    ),
  ];
}
export function correction(q: Question, answer: string) {
  if (q.exercise !== 'sentence-completion') return;
  const blank = q.example?.segments.find((s) => s.blank);
  const form = blank && sentenceForm(q.targets[0], blank.text);
  if (form?.dictionary.includes(fold(answer))) return form.message;
}
