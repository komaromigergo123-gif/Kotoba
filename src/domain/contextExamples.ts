import { db } from '../db/database';
import { now, type Word, type Example } from './models';
export async function installContextExamples() {
  const t = now();
  const entries = [
    ['context-water', '水', 'みず', ['water']],
    ['context-eat', '食べる', 'たべる', ['to eat', 'eat']],
    ['context-book', '本', 'ほん', ['book']],
  ] as const;
  const words: Word[] = entries.map(([id, japanese, reading, meanings]) => ({
    id,
    japanese,
    reading,
    meanings: [...meanings],
    readings: [],
    acceptedJapanese: [],
    partOfSpeech: id === 'context-eat' ? 'verb' : 'noun',
    jlpt: 'N5',
    tags: ['optional-context-examples'],
    packIds: ['context-examples'],
    notes: '',
    source: 'Kotoba optional curated contextual examples',
    createdAt: t,
    updatedAt: t,
    archived: false,
  }));
  const authored = [
    [
      'water',
      '',
      '水',
      'を一杯ください。',
      'Please give me a glass of water.',
      ['water'],
      ['水', 'みず'],
      ['本', '猫'],
      '一杯 means one glass or cup here.',
    ],
    [
      'eat',
      '毎朝、パンを',
      '食べます',
      '。',
      'I eat bread every morning.',
      ['eat', 'to eat'],
      ['食べます', 'たべます'],
      ['飲みます', '読みます'],
      '食べます is the polite form of 食べる.',
    ],
    [
      'book',
      '図書館で',
      '本',
      'を借りました。',
      'I borrowed a book from the library.',
      ['book'],
      ['本', 'ほん'],
      ['水', '犬'],
      '借りました means borrowed.',
    ],
    [
      'eat',
      '昨日、寿司を',
      '食べました',
      '。',
      'I ate sushi yesterday.',
      ['ate', 'eat', 'to eat'],
      ['食べました', 'たべました'],
      ['飲みました', '書きました'],
      '食べました is the polite past form of 食べる.',
    ],
  ] as const;
  const examples: Example[] = authored.map(
    (
      [key, before, surface, after, translation, meanings, answers, distractors, explanation],
      i,
    ) => ({
      id: `context-example-${i + 1}`,
      japanese: before + surface + after,
      translation,
      vocabularyIds: [`context-${key}`],
      targetVocabularyId: `context-${key}`,
      targetSurface: surface,
      contextMeanings: [...meanings],
      segments: [
        { text: before, blank: false, acceptedAnswers: [] },
        { text: surface, blank: true, acceptedAnswers: [...answers] },
        { text: after, blank: false, acceptedAnswers: [] },
      ],
      distractors: [...distractors],
      explanation,
    }),
  );
  await db.transaction('rw', [db.words, db.packs, db.examples], async () => {
    if (!(await db.packs.get('context-examples')))
      await db.packs.add({
        id: 'context-examples',
        name: 'Optional contextual examples',
        description: 'Three words and four authored examples; optional demonstration content.',
        starter: true,
      });
    for (const w of words) if (!(await db.words.get(w.id))) await db.words.add(w);
    for (const e of examples) if (!(await db.examples.get(e.id))) await db.examples.add(e);
  });
}
