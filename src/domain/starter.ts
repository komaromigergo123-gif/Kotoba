import { db } from '../db/database';
import { now, type Word } from './models';
const content: [string, string, string, string, string][] = [
  ['水', 'みず', 'water', 'noun', 'everyday'],
  ['猫', 'ねこ', 'cat', 'noun', 'everyday'],
  ['犬', 'いぬ', 'dog', 'noun', 'everyday'],
  ['本', 'ほん', 'book', 'noun', 'everyday'],
  ['友達', 'ともだち', 'friend', 'noun', 'everyday'],
  ['学校', 'がっこう', 'school', 'noun', 'everyday'],
  ['先生', 'せんせい', 'teacher', 'noun', 'everyday'],
  ['学生', 'がくせい', 'student', 'noun', 'everyday'],
  ['時間', 'じかん', 'time', 'noun', 'everyday'],
  ['今日', 'きょう', 'today', 'noun', 'everyday'],
  ['明日', 'あした', 'tomorrow', 'noun', 'everyday'],
  ['昨日', 'きのう', 'yesterday', 'noun', 'everyday'],
  ['朝', 'あさ', 'morning', 'noun', 'everyday'],
  ['夜', 'よる', 'night', 'noun', 'everyday'],
  ['家', 'いえ', 'house|home', 'noun', 'everyday'],
  ['駅', 'えき', 'station', 'noun', 'everyday'],
  ['電車', 'でんしゃ', 'train', 'noun', 'everyday'],
  ['店', 'みせ', 'shop|store', 'noun', 'everyday'],
  ['食べる', 'たべる', 'to eat|eat', 'verb', 'everyday'],
  ['飲む', 'のむ', 'to drink|drink', 'verb', 'everyday'],
  ['行く', 'いく', 'to go|go', 'verb', 'everyday'],
  ['来る', 'くる', 'to come|come', 'verb', 'everyday'],
  ['見る', 'みる', 'to see|to watch|see|watch', 'verb', 'everyday'],
  ['聞く', 'きく', 'to listen|to hear|listen|hear', 'verb', 'everyday'],
  ['読む', 'よむ', 'to read|read', 'verb', 'everyday'],
  ['書く', 'かく', 'to write|write', 'verb', 'everyday'],
  ['話す', 'はなす', 'to speak|speak', 'verb', 'everyday'],
  ['大きい', 'おおきい', 'big|large', 'adjective', 'everyday'],
  ['小さい', 'ちいさい', 'small|little', 'adjective', 'everyday'],
  ['新しい', 'あたらしい', 'new', 'adjective', 'everyday'],
  ['古い', 'ふるい', 'old', 'adjective', 'everyday'],
  ['楽しい', 'たのしい', 'fun|enjoyable', 'adjective', 'everyday'],
  ['難しい', 'むずかしい', 'difficult|hard', 'adjective', 'everyday'],
  ['簡単', 'かんたん', 'easy|simple', 'adjective', 'everyday'],
  ['ゲーム', 'ゲーム', 'game', 'noun', 'gaming'],
  ['遊ぶ', 'あそぶ', 'to play|play', 'verb', 'gaming'],
  ['勝つ', 'かつ', 'to win|win', 'verb', 'gaming'],
  ['負ける', 'まける', 'to lose|lose', 'verb', 'gaming'],
  ['敵', 'てき', 'enemy|opponent', 'noun', 'gaming'],
  ['味方', 'みかた', 'ally', 'noun', 'gaming'],
  ['武器', 'ぶき', 'weapon', 'noun', 'gaming'],
  ['防具', 'ぼうぐ', 'armor|armour', 'noun', 'gaming'],
  ['攻撃', 'こうげき', 'attack', 'noun', 'gaming'],
  ['防御', 'ぼうぎょ', 'defense|defence', 'noun', 'gaming'],
  ['回復', 'かいふく', 'recovery|healing', 'noun', 'gaming'],
  ['経験', 'けいけん', 'experience', 'noun', 'gaming'],
  ['冒険', 'ぼうけん', 'adventure', 'noun', 'gaming'],
  ['地図', 'ちず', 'map', 'noun', 'gaming'],
  ['保存', 'ほぞん', 'save|storage', 'noun', 'software'],
  ['設定', 'せってい', 'settings|configuration', 'noun', 'software'],
  ['画面', 'がめん', 'screen', 'noun', 'software'],
  ['入力', 'にゅうりょく', 'input', 'noun', 'software'],
  ['出力', 'しゅつりょく', 'output', 'noun', 'software'],
  ['更新', 'こうしん', 'update', 'noun', 'software'],
  ['削除', 'さくじょ', 'deletion', 'noun', 'software'],
  ['検索', 'けんさく', 'search', 'noun', 'software'],
  ['開く', 'ひらく', 'to open|open', 'verb', 'software'],
  ['閉じる', 'とじる', 'to close|close', 'verb', 'software'],
  ['実行', 'じっこう', 'execution', 'noun', 'software'],
  ['接続', 'せつぞく', 'connection', 'noun', 'software'],
];
export function starterWords(): Word[] {
  const t = now();
  return content.map(([japanese, reading, meaning, partOfSpeech, tag], i) => ({
    id: `starter-${i + 1}`,
    japanese,
    reading,
    readings: [],
    meanings: meaning.split('|'),
    acceptedJapanese: [],
    partOfSpeech,
    jlpt: '',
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
