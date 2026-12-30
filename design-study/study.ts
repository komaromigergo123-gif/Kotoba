import type { Kind } from './catalog';
import { kinds } from './catalog';
export type Word = {
  jp: string;
  kana: string;
  en: string[];
  line: string;
  translation: string;
  form: string;
  sound: string;
  hints: string[];
  sense: number;
  conflict?: string;
  alt?: string;
};
function word(
  jp: string,
  kana: string,
  en: string,
  line: string,
  translation: string,
  form = jp,
  sound = kana,
  hint = '',
  conflict?: string,
  alt?: string,
): Word {
  return {
    jp,
    kana,
    en: en.split('|'),
    line,
    translation,
    form,
    sound,
    hints: en.split('|').map((_, i) => (i ? '' : hint)),
    sense: 0,
    conflict,
    alt,
  };
}
export const words = [
  word(
    '終電',
    'しゅうでん',
    'last train|final train',
    'まだ終電に間に合うよ。',
    'We can still catch the last train.',
  ),
  word(
    '改札',
    'かいさつ',
    'ticket gate|ticket barrier',
    '改札の前で待ってるね。',
    'I’ll wait for you in front of the ticket gate.',
  ),
  word(
    '出発',
    'しゅっぱつ',
    'departure|setting off',
    '出発まであと五分だよ。',
    'We have five minutes until departure.',
  ),
  word(
    '乗り換え',
    'のりかえ',
    'transfer|change of trains',
    'この先、乗り換えはある？',
    'Do we have to change trains further on?',
  ),
  word(
    '効く',
    'きく',
    'work|take effect|be effective',
    '薬がやっと効いてきた。',
    'The medicine is finally starting to work.',
    '効いて',
    'きいて',
    'As in medicine taking effect.',
    '働く',
  ),
  word(
    '間に合う',
    'まにあう',
    'make it in time|be in time',
    'あんなに混んでいたのに、どうにか最後の電車に間に合った。',
    'We somehow made it in time for the last train, even though it was so crowded.',
    '間に合った',
    'まにあった',
  ),
  word(
    '見送る',
    'みおくる',
    'see someone off|let go by|postpone',
    '駅まで妹を見送りに行った。',
    'I went to the station to see my sister off.',
    '見送り',
    'みおくり',
  ),
  word(
    '忘れ物',
    'わすれもの',
    'lost property|something left behind',
    '電車の中に忘れ物をした。',
    'I left something on the train.',
  ),
  word(
    '切符',
    'きっぷ',
    'ticket|train ticket',
    '帰りの切符はもう買った？',
    'Have you bought a ticket back yet?',
  ),
  word(
    '明日',
    'あした',
    'tomorrow',
    'また明日、ここで会おう。',
    'Let’s meet here again tomorrow.',
    undefined,
    undefined,
    '',
    undefined,
    'あす',
  ),
  word(
    '働く',
    'はたらく',
    'work|be employed',
    'この店で兄が働いている。',
    'My older brother works at this shop.',
    '働いて',
    'はたらいて',
    'As in doing a job.',
    '効く',
  ),
  word(
    '追いかける',
    'おいかける',
    'chase|run after',
    '逃げた猫を追いかけた。',
    'I chased after the cat that got away.',
    '追いかけた',
    'おいかけた',
  ),
  word(
    '夕暮れ',
    'ゆうぐれ',
    'dusk|twilight',
    '夕暮れの街を歩いた。',
    'I walked through town at dusk.',
  ),
  word(
    '気配',
    'けはい',
    'presence|sign|indication',
    '誰かの気配がする。',
    'I can sense someone nearby.',
  ),
  word(
    '見覚え',
    'みおぼえ',
    'recognition|the feeling of having seen something before',
    'この顔に見覚えはない？',
    'Does this face look familiar?',
  ),
  word('約束', 'やくそく', 'promise|appointment', '約束は守るよ。', 'I’ll keep my promise.'),
  word(
    '支度',
    'したく',
    'preparation|getting ready',
    'そろそろ出かける支度をしよう。',
    'Let’s start getting ready to go out.',
  ),
  word(
    '雨宿り',
    'あまやどり',
    'shelter from the rain|taking shelter from the rain',
    'ここで少し雨宿りしよう。',
    'Let’s get out of the rain here for a bit.',
  ),
  word(
    '遠回り',
    'とおまわり',
    'detour|taking the long way around',
    '少し遠回りして帰ろう。',
    'Let’s take the long way home.',
  ),
  word(
    '横断歩道',
    'おうだんほどう',
    'crosswalk|pedestrian crossing',
    '横断歩道を渡ってから右に曲がってください。',
    'Please turn right after crossing the pedestrian crossing.',
  ),
];
export const packs = [
  {
    name: 'Last train home',
    title: '終電',
    source: 'Dialogue',
    ids: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    progress: 68,
  },
  {
    name: 'A quiet mystery',
    title: '気配',
    source: 'Game',
    ids: [13, 11, 12, 14, 15, 17, 7, 6, 9, 10],
    progress: 42,
  },
  {
    name: 'Around town',
    title: '街角',
    source: 'Everyday',
    ids: [17, 18, 19, 10, 16, 12, 4, 1, 2, 8],
    progress: 25,
  },
  {
    name: 'Plans for tomorrow',
    title: '明日',
    source: 'Dialogue',
    ids: [9, 10, 16, 15, 2, 18, 8, 0, 17, 5],
    progress: 0,
  },
];
export type Question = { kind: Kind; id: number; retry?: boolean };
export type Outcome = 'Correct' | 'Incorrect' | 'Revealed' | 'Familiar' | 'Studied';
export type Attempt = Question & {
  answer: string;
  status: Outcome;
  assisted?: boolean;
  snapshot: Word;
};
export type Session = { queue: Question[]; log: Attempt[]; pending?: Attempt };
export const skill: Record<Kind, string> = {
  ja: 'Recognition',
  en: 'Recognition',
  match: 'Recognition',
  intro: 'Introduction',
  flash: 'Meaning',
  meaning: 'Meaning',
  reading: 'Reading',
  build: 'Writing',
  sentence: 'Context recall',
  choice: 'Context recognition',
};
export function expected(w: Word, k: Kind) {
  if (k === 'reading') return [w.kana, w.alt].filter(Boolean) as string[];
  if (k === 'build' || k === 'en') return [w.jp];
  if (k === 'sentence' || k === 'choice') return [w.form, w.sound];
  return w.en;
}
export function normalize(answer: string) {
  return answer.trim().normalize('NFKC').toLowerCase().replace(/^to /, '').replace(/\s+/g, ' ');
}
export function start(
  pack: number,
  count = 10,
  selected: Kind[] = kinds,
  ids = packs[pack].ids,
): Session {
  return {
    queue: Array.from({ length: count }, (_, i) => ({
      kind: selected[i % selected.length],
      id: ids[i % ids.length],
    })),
    log: [],
  };
}
export const samples: Record<Kind, number> = {
  intro: 3,
  flash: 7,
  ja: 0,
  en: 4,
  meaning: 1,
  reading: 1,
  build: 2,
  match: 0,
  sentence: 5,
  choice: 6,
};
export function example(kind: Kind = 'ja', finished = false): Session {
  const session = start(0);
  const order: Kind[] = [
    'intro',
    'flash',
    'build',
    kind,
    'meaning',
    'reading',
    'en',
    'match',
    'sentence',
    'choice',
  ];
  session.queue = order.map((k, i) => ({
    kind: k,
    id: [8, 3, 2, samples[kind], 1, 1, 4, 0, 5, 6][i],
  }));
  for (const q of session.queue.slice(0, finished ? 10 : 3)) {
    const wrong = finished && (q.kind === 'meaning' || q.kind === 'sentence');
    session.log.push({
      ...q,
      status: wrong ? 'Incorrect' : q.kind === 'intro' ? 'Studied' : 'Correct',
      answer: wrong
        ? q.kind === 'meaning'
          ? 'platform'
          : '間に合う'
        : expected(words[q.id], q.kind)[0],
      snapshot: words[q.id],
    });
  }
  return session;
}
export function recovery(log: Attempt[], q: Question) {
  let level =
    q.id === 1 && q.kind === 'reading'
      ? 2
      : q.id === 0 && skill[q.kind] === 'Recognition'
        ? 1
        : null;
  for (const a of log) {
    if (a.id !== q.id || skill[a.kind] !== skill[q.kind]) continue;
    if (a.status === 'Incorrect' || a.status === 'Revealed') level = 0;
    else if (level !== null && a.status === 'Correct' && !a.assisted && !a.retry)
      level = Math.min(3, level + 1);
  }
  return level;
}
export function advance(s: Session, a: Attempt): Session {
  const retry = !a.retry && ['Incorrect', 'Revealed'].includes(a.status);
  return {
    log: [...s.log, a],
    queue: retry ? [...s.queue, { kind: a.kind, id: a.id, retry: true }] : s.queue,
  };
}
export function undo(s: Session): Session {
  if (s.pending) return { ...s, pending: undefined };
  const a = s.log.at(-1);
  if (!a) return s;
  const added = !a.retry && ['Incorrect', 'Revealed'].includes(a.status);
  return { log: s.log.slice(0, -1), queue: added ? s.queue.slice(0, -1) : s.queue };
}
export function distractors(q: Question, pool: number[], n = 3) {
  const ids = [...new Set([...pool, ...packs[0].ids])].filter(
    (i) => i !== q.id && (q.id !== 4 || i !== 10) && (q.id !== 10 || i !== 4),
  );
  const from = (q.id * 3 + 1) % ids.length;
  const list = [...ids.slice(from), ...ids.slice(0, from)].slice(0, n);
  list.splice((q.id + 1) % (n + 1), 0, q.id);
  return list;
}
