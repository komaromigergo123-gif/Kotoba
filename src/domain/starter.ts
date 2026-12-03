import { db } from '../db/database';
import { now, type Word } from './models';
const content: [string, string, string, string][] = [
  ['水', 'みず', 'water', 'everyday'],
  ['猫', 'ねこ', 'cat', 'everyday'],
  ['犬', 'いぬ', 'dog', 'everyday'],
  ['本', 'ほん', 'book', 'everyday'],
  ['友達', 'ともだち', 'friend', 'everyday'],
  ['学校', 'がっこう', 'school', 'everyday'],
  ['先生', 'せんせい', 'teacher', 'everyday'],
  ['学生', 'がくせい', 'student', 'everyday'],
  ['時間', 'じかん', 'time', 'everyday'],
  ['今日', 'きょう', 'today', 'everyday'],
  ['明日', 'あした', 'tomorrow', 'everyday'],
  ['昨日', 'きのう', 'yesterday', 'everyday'],
  ['朝', 'あさ', 'morning', 'everyday'],
  ['夜', 'よる', 'night', 'everyday'],
  ['家', 'いえ', 'house|home', 'everyday'],
  ['駅', 'えき', 'station', 'everyday'],
  ['電車', 'でんしゃ', 'train', 'everyday'],
  ['店', 'みせ', 'shop|store', 'everyday'],
  ['食べる', 'たべる', 'to eat|eat', 'everyday'],
  ['飲む', 'のむ', 'to drink|drink', 'everyday'],
  ['行く', 'いく', 'to go|go', 'everyday'],
  ['来る', 'くる', 'to come|come', 'everyday'],
  ['見る', 'みる', 'to see|to watch|see|watch', 'everyday'],
  ['聞く', 'きく', 'to listen|to hear|listen|hear', 'everyday'],
  ['読む', 'よむ', 'to read|read', 'everyday'],
  ['書く', 'かく', 'to write|write', 'everyday'],
  ['話す', 'はなす', 'to speak|speak', 'everyday'],
  ['大きい', 'おおきい', 'big|large', 'everyday'],
  ['小さい', 'ちいさい', 'small|little', 'everyday'],
  ['新しい', 'あたらしい', 'new', 'everyday'],
  ['古い', 'ふるい', 'old', 'everyday'],
  ['楽しい', 'たのしい', 'fun|enjoyable', 'everyday'],
  ['難しい', 'むずかしい', 'difficult|hard', 'everyday'],
  ['簡単', 'かんたん', 'easy|simple', 'everyday'],
  ['ゲーム', 'ゲーム', 'game', 'gaming'],
  ['遊ぶ', 'あそぶ', 'to play|play', 'gaming'],
  ['勝つ', 'かつ', 'to win|win', 'gaming'],
  ['負ける', 'まける', 'to lose|lose', 'gaming'],
  ['敵', 'てき', 'enemy|opponent', 'gaming'],
  ['味方', 'みかた', 'ally', 'gaming'],
  ['武器', 'ぶき', 'weapon', 'gaming'],
  ['防具', 'ぼうぐ', 'armor|armour', 'gaming'],
  ['攻撃', 'こうげき', 'attack', 'gaming'],
  ['防御', 'ぼうぎょ', 'defense|defence', 'gaming'],
  ['回復', 'かいふく', 'recovery|healing', 'gaming'],
  ['経験', 'けいけん', 'experience', 'gaming'],
  ['冒険', 'ぼうけん', 'adventure', 'gaming'],
  ['地図', 'ちず', 'map', 'gaming'],
  ['保存', 'ほぞん', 'save|storage', 'software'],
  ['設定', 'せってい', 'settings|configuration', 'software'],
  ['画面', 'がめん', 'screen', 'software'],
  ['入力', 'にゅうりょく', 'input', 'software'],
  ['出力', 'しゅつりょく', 'output', 'software'],
  ['更新', 'こうしん', 'update', 'software'],
  ['削除', 'さくじょ', 'deletion', 'software'],
  ['検索', 'けんさく', 'search', 'software'],
  ['開く', 'ひらく', 'to open|open', 'software'],
  ['閉じる', 'とじる', 'to close|close', 'software'],
  ['実行', 'じっこう', 'execution', 'software'],
  ['接続', 'せつぞく', 'connection', 'software'],
];
export function starterWords(): Word[] {
  const t = now();
  return content.map(([japanese, reading, meaning, tag], i) => ({
    id: `starter-${i + 1}`,
    japanese,
    reading,
    readings: [],
    meanings: meaning.split('|'),
    acceptedJapanese: [],
    tags: [tag, 'starter'],
    packIds: [`starter-${tag}`],
    notes: '',
    source: 'Kotoba curated starter collection',
    createdAt: t,
    updatedAt: t,
    archived: false,
  }));
}
export async function installStarter() {
  await db.transaction('rw', [db.words, db.packs, db.metadata], async () => {
    for (const tag of ['everyday', 'gaming', 'software'])
      await db.packs.put({
        id: `starter-${tag}`,
        name:
          tag === 'everyday'
            ? 'Everyday essentials'
            : tag === 'gaming'
              ? 'Player vocabulary'
              : 'Software & technology',
        description: 'Optional curated Kotoba starter content.',
        starter: true,
      });
    const existing = new Set((await db.words.toArray()).map((w) => w.id));
    await db.words.bulkAdd(starterWords().filter((w) => !existing.has(w.id)));
    await db.metadata.put({ key: 'starter', value: 'installed' });
  });
}
