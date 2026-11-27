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
sentences.columns = ['id', 'japanese', 'translation', 'vocabulary_ids', 'segments', 'tiles'].map(
  (key) => ({ header: key, key, width: 35 }),
);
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
});
const guide = book.addWorksheet('Instructions');
guide.addRow(['Required', 'japanese, reading, meanings']);
guide.addRow(['Multiple values', 'Use JSON string arrays, for example ["to eat","eat"].']);
guide.addRow(['Stable IDs', 'Keep exported IDs to update vocabulary while preserving history.']);
guide.addRow([
  'Sentences',
  'Use explicit segments with text, blank, acceptedAnswers. Vocabulary references use stable IDs.',
]);
guide.columns = [{ width: 24 }, { width: 100 }];
await book.xlsx.writeFile('examples/vocabulary.xlsx');
console.log('Example CSV and XLSX created.');
