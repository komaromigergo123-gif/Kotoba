import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { mkdir, writeFile } from 'node:fs/promises';
const columns = [
  'id',
  'japanese',
  'reading',
  'meanings',
  'accepted_japanese',
  'part_of_speech',
  'jlpt',
  'tags',
  'packs',
  'notes',
  'source',
  'readings',
];
const words = [
  {
    id: 'example-water',
    japanese: '水',
    reading: 'みず',
    meanings: '["water"]',
    accepted_japanese: '[]',
    part_of_speech: 'noun',
    jlpt: 'N5',
    tags: '["everyday"]',
    packs: '["Example collection"]',
    notes: '',
    source: 'Kotoba import example',
    readings: '[]',
  },
  {
    id: 'example-eat',
    japanese: '食べる',
    reading: 'たべる',
    meanings: '["to eat","eat"]',
    accepted_japanese: '[]',
    part_of_speech: 'verb',
    jlpt: 'N5',
    tags: '["everyday"]',
    packs: '["Example collection"]',
    notes: 'Ichidan verb.',
    source: 'Kotoba import example',
    readings: '[]',
  },
];
await mkdir('examples', { recursive: true });
await writeFile('examples/vocabulary.csv', '\uFEFF' + Papa.unparse(words, { columns }));
const book = new ExcelJS.Workbook();
const ws = book.addWorksheet('Vocabulary');
ws.columns = columns.map((key) => ({ header: key, key, width: 24 }));
words.forEach((w) => ws.addRow(w));
const sentences = book.addWorksheet('Sentences');
sentences.columns = [
  'id',
  'japanese',
  'translation',
  'vocabulary_ids',
  'segments',
  'tiles',
  'target_vocabulary_id',
  'target_surface',
  'context_meanings',
  'distractors',
  'explanation',
  'japanese_only',
].map((key) => ({ header: key, key, width: 35 }));
sentences.addRow({
  id: 'example-sentence-water',
  japanese: '水を飲みます。',
  translation: 'I drink water.',
  vocabulary_ids: '["example-water"]',
  segments: JSON.stringify([
    { text: '水', blank: true, acceptedAnswers: ['水', 'みず'] },
    { text: 'を飲みます。', blank: false, acceptedAnswers: [] },
  ]),
  tiles: '["水","を","飲みます","。"]',
  target_vocabulary_id: 'example-water',
  target_surface: '水',
  context_meanings: '["water"]',
  distractors: '["本","猫"]',
  explanation: '水 is the object of 飲みます (drink).',
});
sentences.addRow({
  id: 'example-sentence-eat',
  japanese: '毎朝、パンを食べます。',
  translation: 'I eat bread every morning.',
  vocabulary_ids: '["example-eat"]',
  target_vocabulary_id: 'example-eat',
  target_surface: '食べます',
  context_meanings: '["eat","to eat"]',
  segments: JSON.stringify([
    { text: '毎朝、パンを', blank: false, acceptedAnswers: [] },
    { text: '食べます', blank: true, acceptedAnswers: ['食べます', 'たべます'] },
    { text: '。', blank: false, acceptedAnswers: [] },
  ]),
  tiles: '[]',
  distractors: '["飲みます","読みます"]',
  explanation: '食べます is the polite form of 食べる.',
});
const guide = book.addWorksheet('Instructions');
guide.addRow(['Required', 'japanese, reading, meanings']);
guide.addRow(['Multiple values', 'Use JSON string arrays, for example ["to eat","eat"].']);
guide.addRow(['Stable IDs', 'Keep exported IDs to update vocabulary while preserving history.']);
guide.addRow([
  'Sentences',
  'Use explicit segments with text, blank, acceptedAnswers that reconstruct the complete sentence. Exactly one target blank. target_vocabulary_id must be in vocabulary_ids. target_surface is the exact expression in the sentence. context_meanings and distractors are JSON string arrays. Author every accepted conjugation/kana form. explanation is optional text. Completion shows translation as normal semantic context, not a hint. japanese_only is optional true/false author approval for disambiguated Japanese-only prompts; leave false for these examples. No inferred grammar.',
]);
guide.columns = [{ width: 24 }, { width: 100 }];
await book.xlsx.writeFile('examples/vocabulary.xlsx');
console.log('Example CSV and XLSX created.');
